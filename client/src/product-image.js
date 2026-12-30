const photos = import.meta.glob("./images/DSC*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
export function image(p, large = false) {
  if (p.photoId)
    return (
      "/api/products/" +
      encodeURIComponent(p.id) +
      "/photos/" +
      encodeURIComponent(p.photoId) +
      "/" +
      (large ? "large" : "small")
    );
  const file = p.img.replace(/\.jpg$/i, large ? "-large.webp" : ".webp");
  return photos["./images/" + file] ?? "/images/" + encodeURIComponent(p.img);
}
