import { defineVisualConfig } from 'visual-regression-workflow'

// Visual regression tests. Baselines live in tests/visual/__screenshots__ and are recorded only in
// the pinned Playwright container (CI, or `npx vrw docker`), never on a laptop.
// Options: https://github.com/{{repo}}#configuration

const PORT = {{port}}

export default defineVisualConfig({
  baseURL: `http://127.0.0.1:${PORT}`,
  // Screenshot the production build rather than a dev server, so what is compared is what ships.
  webServer: {
    command: '{{serveCommand}}',
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
})
