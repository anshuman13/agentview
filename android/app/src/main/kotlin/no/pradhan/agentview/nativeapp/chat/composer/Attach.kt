package no.pradhan.agentview.nativeapp.chat.composer

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.platform.PlatformTextInputMethodRequest
import androidx.core.content.FileProvider
import androidx.core.view.inputmethod.EditorInfoCompat
import androidx.core.view.inputmethod.InputConnectionCompat
import androidx.lifecycle.viewModelScope
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import no.pradhan.agentview.nativeapp.app.hub.Hub
import no.pradhan.agentview.nativeapp.app.hub.attach
import no.pradhan.agentview.nativeapp.app.hub.attachUri
import no.pradhan.agentview.nativeapp.chat.transcript.s
import no.pradhan.agentview.nativeapp.ui.IconBtn
import java.io.ByteArrayOutputStream
import java.io.File

private const val PHOTO_MAX_PX = 2048
private const val JPEG_QUALITY = 85
private const val COPY_BUFFER_BYTES = 8192
private const val MAX_IN_MEMORY = 50_000_000L

// A camera shot scaled to at most 2048 px on its long side and turned upright, so it uploads quickly over the VPN.
private fun shrunkJpeg(file: File): ByteArray? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= PHOTO_MAX_PX) sample *= 2
    val raw = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        ?: return null
    val turn = when (
        ExifInterface(
            file.path
        ).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    ) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
    }
    val bmp = if (turn == 0f) {
        raw
    } else {
        Bitmap.createBitmap(
            raw,
            0,
            0,
            raw.width,
            raw.height,
            Matrix().apply {
                postRotate(turn)
            },
            true
        )
    }
    return ByteArrayOutputStream().also { bmp.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, it) }.toByteArray()
}

// The photo in its own file, since the next one is taken into the same `shot` while this one waits.
private fun kept(shot: File) = File.createTempFile("shot", ".jpg", shot.parentFile).also { shot.renameTo(it) }

private fun shrunkOnce(file: File) = try {
    shrunkJpeg(file)
} finally {
    file.delete()
}

private const val MB = 1_000_000L

private fun tooBig(max: Long) = "Files over ${max / MB} MB cannot be attached"

private class FileTooBig : Exception()

// Reads at most MAX_IN_MEMORY + 1 bytes, so a provider that reports no size cannot fill the memory; over the limit it
// throws FileTooBig.
private fun readUri(ctx: Context, uri: Uri) = ctx.contentResolver.openInputStream(uri)?.use { s ->
    val out = ByteArrayOutputStream()
    val buf = ByteArray(COPY_BUFFER_BYTES)
    while (out.size() <= MAX_IN_MEMORY) {
        val n = s.read(buf, 0, minOf(buf.size.toLong(), MAX_IN_MEMORY + 1 - out.size()).toInt())
        if (n < 0) return@use out.toByteArray()
        out.write(buf, 0, n)
    }
    throw FileTooBig()
}

@Composable
fun PhotoButton(hub: Hub, onUploading: (Int) -> Unit, keep: suspend (ByteArray) -> String?, onMark: (String) -> Unit) =
    IconBtn(
        "device-camera",
        "Take photo",
        rememberAttach(hub, onUploading, { _, _, bytes -> keep(bytes) }, onPath = onMark).takePhoto
    )

class Attach(
    val takePhoto: () -> Unit,
    val choosePhoto: () -> Unit,
    val chooseFile: () -> Unit,
    val image: (Uri, String) -> Unit
)

// Tells the keyboard the field takes images, so Gboard stickers, GIFs and clipboard images arrive in onImage with their
// mime type.
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun KeyboardImages(onImage: (Uri, String) -> Unit, content: @Composable () -> Unit) {
    val image by rememberUpdatedState(onImage)
    InterceptPlatformTextInput(remember { imagesToo { uri, mime -> image(uri, mime) } }, content)
}

// One for the life of the field: a new one starts the keyboard again, and letters typed meanwhile are lost.
@OptIn(ExperimentalComposeUiApi::class)
private fun imagesToo(onImage: (Uri, String) -> Unit) =
    PlatformTextInputInterceptor { request, next ->
        next.startInputMethod(object : PlatformTextInputMethodRequest {
            override fun createInputConnection(outAttributes: EditorInfo): InputConnection {
                val conn = request.createInputConnection(outAttributes)
                EditorInfoCompat.setContentMimeTypes(outAttributes, arrayOf("image/*"))
                return InputConnectionCompat.createWrapper(conn, outAttributes) { info, flags, _ ->
                    val mime = info.description.getMimeType(0).takeIf { it.startsWith("image/") }
                        ?: return@createWrapper false
                    val grant = flags and InputConnectionCompat.INPUT_CONTENT_GRANT_READ_URI_PERMISSION != 0
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1 && grant) {
                        if (runCatching { info.requestPermission() }.isFailure) return@createWrapper false
                    }
                    onImage(info.contentUri, mime)
                    true
                }
            }
        })
    }

private tailrec fun Context.activity(): Activity? =
    this as? Activity ?: (this as? ContextWrapper)?.baseContext?.activity()

// A picked file, read when it is its turn. A size of 0 is not known. One with a uri can be sent without reading all of
// it into the memory.
internal class Picked(
    val name: String,
    val mime: String,
    val size: Long,
    val uri: Uri? = null,
    val read: () -> ByteArray?
)

// Sends it as a file of a chat.
internal suspend fun Hub.attachPicked(p: Picked): Attached {
    if (p.uri != null) return attachUri(p.uri, p.name)
    val bytes = withContext(Dispatchers.IO) { runCatching(p.read) }.getOrNull()
    if (bytes == null) notify("Could not read the file")
    return Attached(bytes?.let { attach(p.name, p.mime, it) }?.let { attachMark(p.mime, it) })
}

// Of a page with its own place for files, which takes them as bytes.
private typealias SendBytes = suspend (name: String, mime: String, bytes: ByteArray) -> String?

// The mark of a picked file, null when it did not go, which is then said.
private suspend fun Hub.markOf(p: Picked, send: SendBytes?): String? {
    if (send != null) return sendPicked(p, send)
    val got = attachPicked(p)
    if (got.large) notify(tooBig(MAX_FILE_BYTES))
    return got.mark
}

private suspend fun Hub.sendPicked(p: Picked, send: SendBytes): String? {
    val got = withContext(Dispatchers.IO) { runCatching(p.read) }
    val bytes = got.getOrNull()
    if (bytes == null) {
        notify(if (got.exceptionOrNull() is FileTooBig) tooBig(MAX_IN_MEMORY) else "Could not read the file")
        return null
    }
    return send(p.name, p.mime, bytes)
}

// Uploads each picked file with send, for a page that shows only how many are on their way.
@Composable
fun rememberAttach(
    hub: Hub,
    onUploading: (Int) -> Unit,
    send: (suspend (name: String, mime: String, bytes: ByteArray) -> String?)? = null,
    scan: Boolean = false,
    onPath: (String) -> Unit,
): Attach {
    // One file at a time in the order they were picked, which a Mutex keeps.
    val turn = remember { Mutex() }

    // In the Hub's scope, so leaving the screen mid-upload neither cancels it nor leaves the count stuck.
    return rememberPicker(hub, scan) { p ->
        val max = if (send == null) MAX_FILE_BYTES else MAX_IN_MEMORY
        if (p.size > max) return@rememberPicker hub.notify(tooBig(max))
        onUploading(1)
        hub.viewModelScope.launch {
            try {
                turn.withLock { hub.markOf(p, send)?.let(onPath) }
            } finally {
                onUploading(-1)
            }
        }
    }
}

// The name and the size a file has where it comes from.
private fun nameAndSize(ctx: Context, uri: Uri): Pair<String?, Long> =
    ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
        if (!c.moveToFirst()) return@use null
        c.getColumnIndex(OpenableColumns.DISPLAY_NAME).let { if (it >= 0) c.getString(it) else null } to
            c.getColumnIndex(OpenableColumns.SIZE).let { if (it >= 0 && !c.isNull(it)) c.getLong(it) else 0L }
    } ?: (null to 0L)

private fun pickedImage(ctx: Context, uri: Uri, mime: String): Picked {
    val (name, size) = nameAndSize(ctx, uri)
    val plain = "photo.${mime.substringAfter('/', "jpg").substringBefore('+')}"
    return Picked(name ?: plain, mime, size, uri) { readUri(ctx, uri) }
}

private fun pickedFile(ctx: Context, uri: Uri): Picked {
    val (name, size) = nameAndSize(ctx, uri)
    val mime = ctx.contentResolver.getType(uri) ?: "application/octet-stream"
    return Picked(name ?: uri.lastPathSegment ?: "file", mime, size, uri) { readUri(ctx, uri) }
}

@Composable
internal fun rememberPicker(hub: Hub, scan: Boolean = false, onPick: (Picked) -> Unit): Attach {
    val ctx = LocalContext.current
    val shot = remember { File(File(ctx.cacheDir, "camera").apply { mkdirs() }, "shot.jpg") }
    val image = { uri: Uri, mime: String -> onPick(pickedImage(ctx, uri, mime)) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        uris.forEach { image(it, ctx.contentResolver.getType(it) ?: "image/jpeg") }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        if (ok) {
            val photo = kept(shot)
            // Kept for another try, since the photo is gone once it is read.
            val small by lazy { shrunkOnce(photo) }
            onPick(Picked("camera.jpg", "image/jpeg", 0) { small })
        }
    }

    val camShot = {
        shot.delete()
        runCatching { camera.launch(FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", shot)) }
            .onFailure { hub.notify("No camera app to take a photo") }
        Unit
    }

    // Google's document scanner, as in Drive: finds the page edges, straightens it and cleans it up.
    val scanner = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { res ->
        val uri = GmsDocumentScanningResult.fromActivityResultIntent(res.data)?.pages?.firstOrNull()?.imageUri
        if (res.resultCode != Activity.RESULT_OK || uri == null) return@rememberLauncherForActivityResult
        val read = {
            val page = File.createTempFile("scan", ".jpg", shot.parentFile)
            ctx.contentResolver.openInputStream(uri)?.use { i -> page.outputStream().use { i.copyTo(it) } }
            shrunkOnce(page)
        }
        onPick(Picked("scan.jpg", "image/jpeg", 0, read = read))
    }
    val takePhoto = {
        val act = ctx.activity()
        if (!scan || act == null) {
            camShot()
        } else {
            runCatching {
                GmsDocumentScanning.getClient(
                    GmsDocumentScannerOptions.Builder()
                        .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
                        .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
                        .setPageLimit(1)
                        .setGalleryImportAllowed(true)
                        .build(),
                ).getStartScanIntent(act)
                    .addOnSuccessListener { scanner.launch(IntentSenderRequest.Builder(it).build()) }
                    .addOnFailureListener { camShot() }
            }.onFailure { camShot() }
        }
        Unit
    }

    val documents = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach { onPick(pickedFile(ctx, it)) }
    }

    return Attach(takePhoto, {
        val images = ActivityResultContracts.PickVisualMedia.ImageOnly
        picker.launch(PickVisualMediaRequest(images, isOrderedSelection = true))
    }, { documents.launch(arrayOf("*/*")) }, image)
}
