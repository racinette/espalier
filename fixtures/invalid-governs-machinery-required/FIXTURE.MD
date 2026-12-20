# invalid: a required rule declares `.espalierignore`

`.espalierignore` is present, but it is espalier's own machinery and never
governed, so a required rule for it could only ever report
`missing_required_file` for a file that is right there. espalier refuses the
rule instead, naming the module to delete.

Pins: CONFIG.MD "What is ignored without being configured".
