'use strict';
// 在擴充頁面解碼截圖，統計指定區域的像素

/** clip 為頁面座標 { x, y, width, height }；回傳 count(rgb)、rows(rgb)、ink */
async function pixels(browser, page, clip) {
  browser.decoder ||= await browser.extensionPage('popup.html');
  await page.send('Page.bringToFront'); // 背景分頁不會產生畫面，截圖會逾時
  const { data } = await page.send('Page.captureScreenshot',
    { format: 'png', clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  const raw = await browser.decoder.eval(`(async () => {
    const bytes = Uint8Array.from(atob('${data}'), (c) => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    return { width: image.width, data: Array.from(context.getImageData(0, 0, image.width, image.height).data) };
  })()`);
  return summarize(raw);
}

function summarize({ width, data }) {
  const near = (i, [r, g, b]) => Math.abs(data[i] - r) < 24 && Math.abs(data[i + 1] - g) < 24 && Math.abs(data[i + 2] - b) < 24;
  const matches = (color) => {
    const found = [];
    for (let i = 0; i < data.length; i += 4) if (near(i, color)) found.push(i / 4);
    return found;
  };
  const background = [data[0], data[1], data[2]];
  return {
    data: data.join(),
    count: (color) => matches(color).length,
    rows: (color) => [...new Set(matches(color).map((p) => Math.floor(p / width)))],
    /** 和左上角底色不同的像素數 */
    ink: data.length / 4 - matches(background).length,
  };
}

module.exports = { pixels };
