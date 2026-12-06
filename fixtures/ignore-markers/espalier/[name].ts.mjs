export const description = "a module";

export const guidance = `Reports what each line asks it to: \`REPORT(code,severity)\` on that line, and
\`FILEREPORT(code,severity)\` on the file, without a line.`;

export async function lint({ read, emit }) {
  const text = await read();
  for (const [index, line] of text.split("\n").entries()) {
    for (const [, code, severity] of line.matchAll(/(?<!FILE)REPORT\((\w+),(\w+)\)/g)) {
      emit({ code, severity, message: `${severity} ${code} on this line`, line: index + 1 });
    }
  }
  for (const [, code, severity] of text.matchAll(/FILEREPORT\((\w+),(\w+)\)/g)) {
    emit({ code, severity, message: `${severity} ${code} on the file` });
  }
}
