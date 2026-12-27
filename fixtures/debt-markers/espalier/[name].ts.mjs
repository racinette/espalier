export const description = "a module";

export const guidance = `Reports what each line asks it to: \`REPORT(code,severity)\` on that line, and
\`FILEREPORT(code,severity)\` on the file, without a line. A third argument,
\`fixed\`, forbids covering the finding with a marker.`;

export async function lint({ read, emit }) {
  const text = await read();
  for (const [index, line] of text.split("\n").entries()) {
    for (const [, code, severity, fixed] of line.matchAll(/(?<!FILE)REPORT\((\w+),(\w+)(,fixed)?\)/g)) {
      emit({ code, severity, message: `${severity} ${code} on this line${fixed ? ", fixed" : ""}`, line: index + 1, ...(fixed ? { ignorable: false } : {}) });
    }
  }
  for (const [, code, severity, fixed] of text.matchAll(/FILEREPORT\((\w+),(\w+)(,fixed)?\)/g)) {
    emit({ code, severity, message: `${severity} ${code} on the file${fixed ? ", fixed" : ""}`, ...(fixed ? { ignorable: false } : {}) });
  }
}
