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

private const val TOO_BIG = "Files over 50 MB cannot be attached"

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

private suspend fun Hub.attachBytes(name: String, mime: String, bytes: ByteArray) =
    attach(name, mime, bytes)?.let { attachMark(mime, it) }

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

// Of a page with its own place for files, which takes them as bytes.
private typealias SendBytes = suspend (name: String, mime: String, bytes: ByteArray) -> String?

// In the Hub's scope, so leaving the screen mid-upload neither cancels it nor leaves the count stuck.
private class Uploads(
    private val hub: Hub,
    private val ctx: Context,
    private val send: SendBytes?,
    private val onUploading: (Int) -> Unit,
    private val onPath: (String) -> Unit
) {
    private fun run(block: suspend () -> String?) {
        onUploading(1)
        hub.viewModelScope.launch {
            try {
                block()?.let(onPath)
            } finally {
                onUploading(-1)
            }
        }
    }

    fun bytes(name: String, mime: String, read: () -> ByteArray?) = run {
        val got = withContext(Dispatchers.IO) { runCatching(read) }
        val bytes = got.getOrNull()
        if (bytes == null) {
            hub.notify(if (got.exceptionOrNull() is FileTooBig) TOO_BIG else "Could not read the file")
            null
        } else {
            (send ?: hub::attachBytes)(name, mime, bytes)
        }
    }

    fun uri(name: String, mime: String, uri: Uri) =
        if (send == null) run { hub.attachUri(uri, name) } else bytes(name, mime) { readUri(ctx, uri) }

    fun picked(uri: Uri) {
        val r = ctx.contentResolver
        val name = r.query(uri, null, null, null, null)?.use { c ->
            val at = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (at >= 0 && c.moveToFirst()) c.getString(at) else null
        }
        uri(name ?: uri.lastPathSegment ?: "file", r.getType(uri) ?: "application/octet-stream", uri)
    }
}

@Composable
fun rememberAttach(
    hub: Hub,
    onUploading: (Int) -> Unit,
    send: (suspend (name: String, mime: String, bytes: ByteArray) -> String?)? = null,
    scan: Boolean = false,
    onPath: (String) -> Unit,
): Attach {
    val ctx = LocalContext.current
    val shot = remember { File(File(ctx.cacheDir, "camera").apply { mkdirs() }, "shot.jpg") }

    val uploads = Uploads(hub, ctx, send, onUploading, onPath)
    val image = { uri: Uri, mime: String ->
        uploads.uri("photo.${mime.substringAfter('/', "jpg").substringBefore('+')}", mime, uri)
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) image(uri, ctx.contentResolver.getType(uri) ?: "image/jpeg")
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        if (ok) uploads.bytes("camera.jpg", "image/jpeg") { shrunkJpeg(shot) }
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
        uploads.bytes("scan.jpg", "image/jpeg") {
            shot.delete()
            ctx.contentResolver.openInputStream(uri)?.use { i -> shot.outputStream().use { i.copyTo(it) } }
            shrunkJpeg(shot)
        }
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

    val document = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri != null) uploads.picked(uri)
    }

    return Attach(takePhoto, {
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }, { document.launch(arrayOf("*/*")) }, image)
}
