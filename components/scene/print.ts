/**
 * Draw a piece of the page on a canvas as the browser laid it out: boxes,
 * pictures and lines of text, in place and in colour. Printed on the billboards,
 * so they read the same from far away as when the real text lies over them.
 */
export function printPage(el: HTMLElement, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(el.offsetWidth * scale);
  canvas.height = Math.round(el.offsetHeight * scale);
  const g = canvas.getContext("2d")!;
  // measure it lying flat, before it was bent into the picture
  const bent = el.style.transform;
  el.style.transform = "none";
  const home = el.getBoundingClientRect();
  g.scale(scale, scale);
  const place = (r: DOMRect) => [r.x - home.x, r.y - home.y, r.width, r.height] as const;

  const visit = (node: Element) => {
    const css = getComputedStyle(node);
    if (css.display === "none" || node.classList.contains("sr-only")) return;
    const [x, y, w, h] = place(node.getBoundingClientRect());
    if (!/, 0\)$|transparent/.test(css.backgroundColor)) {
      g.fillStyle = css.backgroundColor;
      g.fillRect(x, y, w, h);
    }
    const line = parseFloat(css.borderTopWidth);
    if (line > 0) {
      g.fillStyle = css.borderTopColor;
      g.fillRect(x, y, w, line);
      if (parseFloat(css.borderLeftWidth) > 0) {
        g.fillRect(x, y + h - line, w, line);
        g.fillRect(x, y, line, h);
        g.fillRect(x + w - line, y, line, h);
      }
    }
    if (node instanceof HTMLImageElement && node.complete && node.naturalWidth) {
      const k = Math.max(w / node.naturalWidth, h / node.naturalHeight);
      const [px, py] = css.objectPosition.split(" ").map((v) => parseFloat(v) / 100);
      const sw = w / k;
      const sh = h / k;
      g.drawImage(node, (node.naturalWidth - sw) * px, (node.naturalHeight - sh) * py, sw, sh, x, y, w, h);
    }
    // a small drawing: the arrow on a link
    if (node instanceof SVGSVGElement) {
      const { width, height, x: left, y: top } = node.viewBox.baseVal;
      g.save();
      g.translate(x, y);
      g.scale(w / (width || 24), h / (height || 24));
      g.translate(-left, -top);
      for (const path of Array.from(node.querySelectorAll("path"))) {
        const look = getComputedStyle(path);
        const line = new Path2D(path.getAttribute("d") ?? "");
        g.lineWidth = parseFloat(look.strokeWidth) || 0;
        g.lineCap = look.strokeLinecap as CanvasLineCap;
        g.lineJoin = look.strokeLinejoin as CanvasLineJoin;
        if (look.fill !== "none") {
          g.fillStyle = look.fill;
          g.fill(line);
        }
        if (look.stroke !== "none") {
          g.strokeStyle = look.stroke;
          g.stroke(line);
        }
      }
      g.restore();
      return;
    }
    for (const child of Array.from(node.childNodes)) {
      if (child instanceof Element) visit(child);
      else if (child.textContent?.trim()) words(child as Text, css);
    }
  };
  const words = (node: Text, css: CSSStyleDeclaration) => {
    g.fillStyle = css.color;
    g.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    g.textBaseline = "alphabetic";
    const range = document.createRange();
    const text = node.data;
    // (a word with a hyphen in it can be split over two lines)
    const pieces = Array.from(text.matchAll(/\S+/g)).flatMap((word) => {
      range.setStart(node, word.index!);
      range.setEnd(node, word.index! + word[0].length);
      if (range.getClientRects().length < 2) return [[word.index!, word[0]] as const];
      let from = word.index!;
      return (word[0].match(/[^-]*-+|[^-]+$/g) ?? [word[0]]).map((part) => [(from += part.length) - part.length, part] as const);
    });
    for (const [from, word] of pieces) {
      range.setStart(node, from);
      range.setEnd(node, from + word.length);
      const [x, y, , h] = place(range.getBoundingClientRect());
      const m = g.measureText("x");
      const up = m.fontBoundingBoxAscent;
      const down = m.fontBoundingBoxDescent;
      g.fillText(css.textTransform === "uppercase" ? word.toUpperCase() : word, x, y + (h - up - down) / 2 + up);
    }
  };
  visit(el);
  el.style.transform = bent;
  return canvas;
}
