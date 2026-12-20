# Lint bases configuration: not a path

Guards docs/CONFIG.MD `lint.bases`: a value that is not one non-empty string,
here a list of paths, fails configuration loading rather than being read as
several modules.
