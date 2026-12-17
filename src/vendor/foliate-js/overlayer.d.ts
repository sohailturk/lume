// Type declarations for the vendored foliate-js overlayer.js module.

export class Overlayer {
  readonly element: SVGSVGElement;
  add(
    key: string,
    range: Range | ((root: Node) => Range),
    draw: (rects: DOMRectList, options?: Record<string, unknown>) => SVGElement,
    options?: Record<string, unknown>,
  ): void;
  remove(key: string): void;
  redraw(): void;
  hitTest(point: { x: number; y: number }): [string, Range] | [];
  static underline(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
  static strikethrough(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
  static squiggly(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
  static highlight(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
  static outline(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
  static copyImage(rects: DOMRectList, options?: Record<string, unknown>): SVGElement;
}
