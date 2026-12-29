// Reach the same filters, overview and batch actions from the compact home.
async function openHomeTools(page) {
  const more = page.locator('.home-more');
  if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
  await page.locator('body.home-expanded .task-planning-bar').waitFor();
}
module.exports = { openHomeTools };
