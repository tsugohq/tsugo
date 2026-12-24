/** The text that Turbo 8.0.23 puts in a <style>. A policy permits it only if each character is the same, and a test compares them. */
export const PROGRESS_BAR = `.turbo-progress-bar {
  position: fixed;
  display: block;
  top: 0;
  left: 0;
  height: 3px;
  background: #0076ff;
  z-index: 2147483647;
  transition:
    width 300ms ease-out,
    opacity 150ms 150ms ease-in;
  transform: translate3d(0, 0, 0);
}
`
