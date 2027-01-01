const SIDE = 64;

/** Shrinks a picture to a small square, because every page that shows channels loads all their icons. */
export async function smallIcon(file: File): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("无法读取这张图片，请换一张 PNG、JPG 或 WebP。");
  });
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const scale = Math.min(SIDE / picture.width, SIDE / picture.height);
  const [width, height] = [picture.width * scale, picture.height * scale];
  canvas.getContext("2d")?.drawImage(picture, (SIDE - width) / 2, (SIDE - height) / 2, width, height);
  return canvas.toDataURL("image/png");
}
