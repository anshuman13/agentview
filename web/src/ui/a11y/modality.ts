// Whether the last input was a key press or a pointer press, so a menu can focus its first item only when it was
// opened from the keyboard.
let last: 'keyboard' | 'pointer' = 'pointer';
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener(
    'keydown',
    () => {
      last = 'keyboard';
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    () => {
      last = 'pointer';
    },
    true,
  );
}

export const lastInputWasKeyboard = () => last === 'keyboard';
