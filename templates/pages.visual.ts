import { screenshotPages } from 'visual-regression-workflow'

// One full-page capture per path, at desktop and mobile widths. One page of each template is
// usually enough: a styling change that breaks one blog post breaks all of them.
// For interactive states (an open menu, a filled form), write a test with `test` and `expect`
// from 'visual-regression-workflow'; see the README.
screenshotPages(['/'])
