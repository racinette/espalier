export const description = "a module";

export const guidance = `Reports what each line asks it to: \`REPORT(code,severity)\` on that line,
and \`ELSEWHERE(target,line,code)\` as a warning on another file's line. A
last argument, \`fixed\`, forbids ignoring the finding.`;

export async function lint({ read, emit }) {
  const text = await read();
  for (const [index, line] of text.split("\n").entries()) {
    for (const [, code, severity, fixed] of line.matchAll(/REPORT\((\w+),(\w+)(,fixed)?\)/g)) {
      emit({ code, severity, message: `${severity} ${code} on this line`, line: index + 1, ...(fixed ? { ignorable: false } : {}) });
    }
  }
  for (const [, target, line, code, fixed] of text.matchAll(/ELSEWHERE\(([\w./]+),(\d+),(\w+)(,fixed)?\)/g)) {
    emit({ path: target, code, severity: "warning", message: `${code}, found elsewhere`, line: Number(line), ...(fixed ? { ignorable: false } : {}) });
  }
}
