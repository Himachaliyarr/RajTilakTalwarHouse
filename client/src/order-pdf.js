import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import store from "./store.json";
import logoUrl from "./images/rajtilak-logo.webp";

const navy = rgb(0.06, 0.15, 0.23);
const gold = rgb(0.87, 0.69, 0.36);
const muted = rgb(0.32, 0.38, 0.44);
const white = rgb(1, 1, 1);
const money = (value) => "INR " + value.toLocaleString("en-IN");

async function embedLogo(doc) {
  // pdf-lib needs PNG or JPEG. Preserve the WebP logo's transparent background.
  const image = new Image();
  image.src = logoUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  return doc.embedPng(canvas.toDataURL("image/png"));
}

export async function orderPdf(order, delivery) {
  const doc = await PDFDocument.create();
  doc.setTitle("Order confirmation | " + order.id);
  doc.setAuthor("Raj Tilak Talwar House");
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await embedLogo(doc).catch(() => null);
  let page, y;
  function text(
    value,
    x,
    top,
    size = 11,
    font = normal,
    color = navy,
    right = false,
  ) {
    if (right) x -= font.widthOfTextAtSize(value, size);
    page.drawText(value, { x, y: 842 - top, size, font, color });
  }
  function box(top, height, color, x = 40, width = 515) {
    page.drawRectangle({ x, y: 842 - top - height, width, height, color });
  }
  function newPage() {
    page = doc.addPage([595, 842]);
    box(0, 84, navy, 0, 595);
    box(84, 3, gold, 0, 595);
    if (logo) {
      const size = logo.scaleToFit(174, 58);
      page.drawImage(logo, { x: 40, y: 800 - size.height / 2, ...size });
    } else {
      text("Raj Tilak Talwar House", 40, 49, 21, bold, white);
    }
    text("ORDER CONFIRMATION", 555, 24, 10, bold, gold, true);
    text(order.id, 555, 46, 14, bold, white, true);
    const date = new Date(order.date)
      .toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Kolkata",
      })
      .replace(/\s/g, " ");
    text(date + " IST", 555, 65, 10, normal, white, true);
    box(785, 1, gold);
    text(store.phone + "   |   " + store.email, 40, 808, 10, normal, muted);
    text("Page " + doc.getPageCount(), 555, 808, 10, normal, muted, true);
    y = 117;
  }

  // Standard PDF fonts lack Indic scripts. Let the browser shape those lines.
  async function lines(value, width) {
    const clean = value.replace(/\s+/gu, " ").trim();
    const unicode = /[^\x20-\x7e]/.test(clean);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.font = "33px sans-serif";
    const measure = unicode
      ? (s) => ctx.measureText(s).width / 3
      : (s) => normal.widthOfTextAtSize(s, 11);
    const wrapped = [];
    let line = "";
    for (const word of clean.split(" ")) {
      if (line && measure(line + " " + word) > width) {
        wrapped.push(line);
        line = "";
      }
      if (measure(word) <= width) {
        line += (line ? " " : "") + word;
        continue;
      }
      for (const char of word) {
        if (measure(line + char) > width) {
          wrapped.push(line);
          line = "";
        }
        line += char;
      }
    }
    wrapped.push(line);
    if (!unicode) return wrapped.map((s) => (top) => text(s, 40, top));
    canvas.width = width * 3;
    canvas.height = 54;
    ctx.font = "33px sans-serif";
    ctx.fillStyle = "#10263b";
    const result = [];
    for (const s of wrapped) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillText(s, 0, 39);
      const image = await doc.embedPng(canvas.toDataURL());
      result.push((top) =>
        page.drawImage(image, {
          x: 40,
          y: 842 - top - 5,
          width,
          height: 18,
        }),
      );
    }
    return result;
  }

  newPage();
  text("DELIVER TO", 40, y, 10, bold, muted);
  y += 22;
  for (const field of [
    delivery.name,
    delivery.address,
    "PIN " + delivery.pincode + "   |   " + delivery.phone,
  ]) {
    for (const draw of await lines(field, 515)) {
      if (y > 755) newPage();
      draw(y);
      y += 17;
    }
  }
  function tableHeader() {
    box(y - 13, 27, rgb(0.93, 0.95, 0.96));
    text("ITEM", 46, y + 4, 9, bold, muted);
    for (const [title, x] of [
      ["QTY", 312],
      ["UNIT PRICE", 424],
      ["AMOUNT", 550],
    ])
      text(title, x, y + 4, 9, bold, muted, true);
    y += 35;
  }
  y += 22;
  if (y > 665) newPage();
  tableHeader();
  for (const item of order.items) {
    const title = await lines(item.title, 227);
    if (y + title.length * 17 > 760) {
      newPage();
      tableHeader();
    }
    text(String(item.qty), 312, y, 11, normal, navy, true);
    text(money(item.price), 424, y, 11, normal, navy, true);
    text(money(item.price * item.qty), 550, y, 11, bold, navy, true);
    for (const draw of title) {
      draw(y);
      y += 17;
    }
    box(y - 5, 0.6, rgb(0.85, 0.87, 0.89));
    y += 16;
  }
  if (y + 138 > 770) newPage();
  text("Order total", 40, y);
  text(money(order.total), 550, y, 12, bold, navy, true);
  y += 24;
  text(
    order.paymentMode === "full"
      ? "Paid online in full"
      : "Advance paid online",
    40,
    y,
  );
  text(money(order.paidNow), 550, y, 12, bold, navy, true);
  y += 34;
  box(y - 21, 33, navy);
  text("Cash due on delivery", 50, y, 12, bold, white);
  text(money(order.codDue), 545, y, 12, bold, white, true);
  text(
    "Razorpay payment ID: " + order.paymentId,
    40,
    y + 37,
    10,
    normal,
    muted,
  );
  text(
    "Track your order with the order ID and checkout mobile number.",
    40,
    y + 57,
    10,
    normal,
    muted,
  );
  return new Blob([await doc.save()], { type: "application/pdf" });
}
