export const description = "a web module";

export const guidance = `Export one page.`;

export async function lint({ emit }) {
  emit({ code: "web_note", severity: "warning", message: "the child espalier's warning", line: 2 });
}
