import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ArtworkImage } from "../domain/schema";
import { ArtFrame, scaleSizes } from "./ProductArt";

afterEach(cleanup);

const art = (over: Partial<ArtworkImage> = {}): ArtworkImage => ({
  src: "media/v1/med-0123456789abcdef/0123456789abcdef.png", width: 1672, height: 941, alt: "LifeOS artwork", provenance: "test", kind: "official",
  variants: [{ src: "media/v1/med-1111111111111111/1111111111111111.webp", width: 640 }, { src: "media/v1/med-2222222222222222/2222222222222222.webp", width: 1280 }],
  avif: false, crop: null, presentation: null, ...over,
});
const vars = (el: HTMLElement) => Object.fromEntries(["--ar", "--ar-m", "--cw", "--cw-m", "--content-ar"].map((k) => [k, el.style.getPropertyValue(k)]));

describe("ArtFrame", () => {
  it("shows the whole artwork with Adaptive, with every responsive size in srcset and the original as the largest", () => {
    const { container } = render(<ArtFrame art={art({ presentation: { ratio: "original", fit: "adaptive" } })} surface="card" sizes="380px" />);
    const frame = container.querySelector<HTMLElement>(".art-frame")!;
    expect(frame.dataset.fit).toBe("adaptive");
    expect(Number(vars(frame)["--ar"])).toBeCloseTo(1672 / 941, 9);
    expect(vars(frame)["--cw"]).toBe("100.000%");
    const img = container.querySelector("img")!;
    expect(img.className).toBe("art-frame__img"); // whole image, no crop positioning
    expect(img.getAttribute("srcset")).toBe("/media/v1/med-1111111111111111/1111111111111111.webp 640w, /media/v1/med-2222222222222222/2222222222222222.webp 1280w, /media/v1/med-0123456789abcdef/0123456789abcdef.png 1672w");
    expect(img.getAttribute("sizes")).toBe("380px");
    expect(img.getAttribute("width")).toBe("1672");
    expect(img.getAttribute("height")).toBe("941");
    expect(frame.getAttribute("aria-label")).toBe("LifeOS artwork");
  });

  it("legacy covers keep their 3:1 crop exactly, sized by the crop, with sharper sizes for the zoom", () => {
    const crop = { x: 0, y: 0.2, w: 1, h: 0.5 };
    const { container } = render(<ArtFrame art={art({ width: 3000, height: 2000, crop, variants: [{ src: "media/products/x/banner-1200.webp", width: 1200 }] })} surface="banner" sizes="1180px" decorative />);
    const frame = container.querySelector<HTMLElement>(".art-frame")!;
    expect(frame.dataset.fit).toBe("legacy");
    expect(Number(vars(frame)["--ar"])).toBeCloseTo(3, 9);
    const img = container.querySelector<HTMLImageElement>("img")!;
    expect(img.className).toContain("art-frame__img--crop");
    expect(img.style.width).toBe("100%");
    expect(img.style.height).toBe("200%");
    expect(img.style.top).toBe("-40%");
    expect(frame.getAttribute("role")).toBeNull();
  });

  it("clamps a tall frame on cards and centres the whole image inside, narrower, never cut", () => {
    const { container } = render(<ArtFrame art={art({ width: 1080, height: 1920, variants: [], presentation: { ratio: "original", fit: "adaptive" } })} surface="card" sizes="380px" />);
    const v = vars(container.querySelector<HTMLElement>(".art-frame")!);
    expect(v["--ar"]).toBe("0.8");
    expect(v["--cw"]).toBe("70.313%");
    expect(Number(v["--content-ar"])).toBeCloseTo(0.5625, 9);
  });

  it("a forced phone layout uses the mobile limits everywhere (Control Center previews)", () => {
    const a = art({ width: 1000, height: 1000, variants: [], presentation: { ratio: "1:1", fit: "contain" } });
    const desktop = vars(render(<ArtFrame art={a} surface="banner" sizes="400px" force="desktop" />).container.querySelector<HTMLElement>(".art-frame")!);
    cleanup();
    const phone = vars(render(<ArtFrame art={a} surface="banner" sizes="400px" force="mobile" />).container.querySelector<HTMLElement>(".art-frame")!);
    expect(Number(desktop["--ar"])).toBeCloseTo(4 / 3, 9);
    expect(desktop["--ar-m"]).toBe(desktop["--ar"]);
    expect(phone["--ar"]).toBe("1");
  });

  it("scales sizes for a zoomed crop", () => {
    expect(scaleSizes("(max-width: 700px) 86vw, 380px", 0.5)).toBe("(max-width: 700px) calc(86vw / 0.5000), calc(380px / 0.5000)");
    expect(scaleSizes("380px", 1)).toBe("380px");
  });
});
