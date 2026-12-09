---
trigger: always_on
---

# File Size & Modularity Limits

- **Keep source files compact**: Target `<= 500` lines (hard ceiling `700` lines) for `.rs`, `.swift`, `.ts`, and `.tsx` files. Do not keep appending new features to a file that already exceeds `500` lines — extract a cohesive submodule or subcomponent first.
- **Split by responsibility, not boilerplate**: Avoid artificial 1-function files or speculative abstractions; split only along clear domain boundaries.
- **Rust (`src-tauri/src/`)**:
  - Convert large modules into `<module>/mod.rs` with focused submodules (e.g. `ocr.rs`, `sanitize.rs`, `augment.rs`) while keeping `crate::<module>::*` public APIs re-exported from `mod.rs`.
  - Keep unit tests in separate files: `#[cfg(test)] #[path = "<name>_tests.rs"] mod tests;` for single-file modules, or `<module>/tests/{mod.rs,<domain>.rs}` for multi-file modules.
- **Swift (`src-tauri/macos-helper/`)**:
  - Keep each subsystem in its own `.swift` file (shared capture/image helpers, augment OCR, board HUD OCR, recorder, clipboard) and compile them together in `src-tauri/build.rs` with `-whole-module-optimization`.
  - Remove legacy/unused helper binaries or CLI sources instead of keeping parallel copies.
- **React / TypeScript (`src/components/`)**:
  - When a component approaches `500` lines, extract pure helpers/types (`*Utils.ts(x)`) and distinct UI sections (charts, modals, pickers, tables) into `src/components/<feature>/`, re-exporting public types from the main component file so imports stay stable.
