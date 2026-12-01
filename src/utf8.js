export function enableUtf8() {
  try {
    if (process.stdout && process.stdout.setDefaultEncoding) {
      process.stdout.setDefaultEncoding('utf8');
    }
    if (process.stderr && process.stderr.setDefaultEncoding) {
      process.stderr.setDefaultEncoding('utf8');
    }
  } catch {
    // Encoding is best-effort; never crash the CLI for it.
  }
}

/** @param {string} text */
export function writeStdout(text) {
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
}

/** @param {string} text */
export function writeStderr(text) {
  process.stderr.write(text.endsWith('\n') ? text : `${text}\n`);
}
