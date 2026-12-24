// Go to a page with a FULL browser load instead of router.push.
// Use it whenever WHO is signed in changes. Next.js keeps visited pages in the
// browser, so router.push could show a page rendered for the previous user (or
// for nobody). A full load throws all of those away.
export function fullPageLoad(path: "/" | "/board") {
  window.location.assign(path);
}
