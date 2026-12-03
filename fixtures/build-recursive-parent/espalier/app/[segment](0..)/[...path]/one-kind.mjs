export const description = "a page or a route handler, not both";
export const aggregate = true;
export const targets = ["page.tsx", "route.ts"];
export const guidance = "A segment serves a page or a route handler, never both.";
export function lint({ matches, emit }) {
  if (matches.length > 1) emit({ code: "page_and_route", message: "this segment has both a page and a route handler", severity: "error" });
}
