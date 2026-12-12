import { parseCompatible as parse, stringifyCompatible as stringify } from "./compatible.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderHtml } from "../src/render.js";
import { sanitizeHtml, type HtmlAllowlist } from "../src/html.js";
import type { Document } from "../src/types.js";

// CommonMark's and GFM's HTML-block and raw-HTML examples. Raw HTML is read
// in the trusted profile, which keeps it, so block boundaries are visible.
// Output filtering is the renderer's: each example's tags are allowed, and the
// expected HTML passes through the same filter before comparison.
interface Example { example: number; section: string; markdown: string; html: string }
const { sources } = JSON.parse(readFileSync(new URL("./fixtures/html-spec-examples.json", import.meta.url), "utf8")) as { sources: Record<string, { examples: Example[] }> };
// GFM 0.29 predates CommonMark 0.31's comment rules, the base of Expressive
// Markdown; its tag filter escapes tags on output, a renderer decision. In
// Expressive Markdown `/>` closes every element, so `<a/><b2/>` is two
// elements, and a stray end tag such as example 148's `</p>` is ignored.
const selfClosing = "`/>` closes every element", stray = "a stray end tag is ignored";
const superseded: Record<string, Record<number, string>> = { commonmark: { 148: stray, 614: selfClosing, 615: selfClosing }, gfm: { 118: stray, 637: selfClosing, 638: selfClosing, 649: "CommonMark 0.31 comments", 650: "CommonMark 0.31 comments", 657: "GFM tag filter on output" } };
const allowlist = (text: string): HtmlAllowlist => {
  const tags = new Set<string>(), attributes = new Set<string>();
  for (const match of text.matchAll(/<\/?([A-Za-z][A-Za-z0-9-]*)([^>]*)>/g)) {
    tags.add(match[1]!.toLowerCase());
    for (const name of match[2]!.matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)\s*(?==|\s|\/|$)/g)) if (!/^on/i.test(name[1]!)) attributes.add(name[1]!.toLowerCase());
  }
  return { tags: [...tags], attributes: { "*": [...attributes] } };
};
const normalize = (html: string) => html.replace(/\s+/g, " ").replace(/\s*(<[^>]+>)\s*/g, "$1").trim();

for (const [name, { examples }] of Object.entries(sources)) describe(`${name} HTML examples`, () => {
  it.each(examples.filter(example => !superseded[name]?.[example.example]))("example $example ($section)", ({ markdown, html }) => {
    const allow = allowlist(markdown + html);
    expect(normalize(renderHtml(parse(markdown, { trustedHtml: true }), { trustedHtml: allow }))).toBe(normalize(sanitizeHtml(html, {}, allow)));
  });
});

describe("an element's tags in separate HTML blocks", () => {
  const sources = [
    "<div class=\"entry\">\n\n::: tip Heads up\nSome **bold** text.\n:::\n\n</div>\n",
    "<details>\n<summary>Release notes</summary>\n\nThis paragraph is **Markdown**.\n\n</details>\n",
  ];
  it.each(sources)("keeps both tags as authored in the safe profile: %j", source => {
    const document = parse(source);
    expect(document.body[0]).toMatchObject({type:"html",display:"block"});
    expect(document.body.at(-1)).toMatchObject({type:"html",display:"block"});
    expect(stringify(document)).toBe(source);
  });
  it.each(sources)("keeps both tags as authored in the trusted profile: %j", source => {
    expect(stringify(parse(source, {trustedHtml:true}), {trustedHtml:true})).toBe(source);
  });
  it("nests the container inside the div when rendering", () => {
    expect(renderHtml(parse(sources[0]!))).toBe('<div class="entry"><section data-type="tip"><header>Heads up</header><p>Some <strong>bold</strong> text.</p></section></div>');
  });
  it("nests the Markdown inside the details when rendering", () => {
    expect(renderHtml(parse(sources[1]!))).toBe("<details>\n<summary>Release notes</summary><p>This paragraph is <strong>Markdown</strong>.</p></details>");
  });
});

describe("native heading alignment", () => {
  it.each(["left", "center", "right", "justify"])("keeps %s alignment and responsive picture choices", align => {
    const source = `<h1 align="${align}"><picture><source media="(prefers-color-scheme: dark)" srcset="dark.svg"><img src="light.svg" alt="Logo" width="280"></picture></h1>`;
    const codes: string[] = [];
    const document = parse(source, {onDiagnostic: diagnostic => codes.push(diagnostic.code)});
    const html = renderHtml(document);
    expect(codes).not.toContain("stray-end-tag");
    expect(html).not.toContain("</source>");
    expect(html).toContain(`<h1 align="${align}">`);
    expect(html).toContain('srcset="dark.svg"');
    expect(html).toContain('src="light.svg"');
    expect(renderHtml(parse(stringify(document)))).toBe(html);
    expect(sanitizeHtml(html, {})).toBe(html);
  });

  it("filters invalid alignment, handlers and unsafe image URLs independently", () => {
    const html = renderHtml(parse('<h2 align="center; color:red" onclick="alert(1)"><img src="javascript:alert(1)" alt="Safe"></h2>'));
    expect(html).not.toMatch(/align=|onclick|javascript:/);
    expect(html).toContain('alt="Safe"');
  });
});

describe("native picture content", () => {
  it.each([">", " />"])("retains responsive sources ending with %s and the fallback image in inline HTML", ending => {
    const source = `<picture><source media="(prefers-color-scheme: dark)" srcset="dark.svg"${ending}<img src="light.svg" alt="Logo"></picture>`;
    const codes: string[] = [];
    const document = parse(source, {onDiagnostic: diagnostic => codes.push(diagnostic.code)});
    const html = renderHtml(document);
    expect(codes).not.toContain("stray-end-tag");
    expect(html).not.toContain("</source>");
    expect(html).toContain('<source media="(prefers-color-scheme: dark)" srcset="dark.svg"');
    expect(html).toContain('<img src="light.svg" alt="Logo"');
    expect(html).not.toContain("&lt;source");
    expect(renderHtml(parse(stringify(document)))).toBe(html);
  });

  it("still filters unsafe URLs and event handlers in picture content", () => {
    const html = renderHtml(parse('<picture><source srcset="javascript:alert(1)"><img src="safe.png" onerror="alert(1)" alt="Safe"></picture>'));
    expect(html).toContain('src="safe.png"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("onerror");
  });
});

describe("literal text in native inline wrappers", () => {
  it.each([["$alpha", "$beta"], ["alpha$", "beta$"], ["$", "$"]])("keeps dollars literal across separate native code wrappers: %s and %s", (first, second) => {
    const document: Document = {type:"document",version:1,syntax:"compatible",body:[{type:"paragraph",children:[
      {type:"strong",children:[{type:"inlineCode",value:first}]},
      {type:"strong",value:" and "},
      {type:"strong",children:[{type:"inlineCode",value:second}]},
    ]}]};
    const read = parse(stringify(document));
    expect(read.body).toEqual(document.body);
    expect(renderHtml(read)).toBe(renderHtml(document));
    expect(() => stringify(read)).not.toThrow();
  });

  it.each(["data-*", "**literal**", "https://example.test/a_b?x=[1]&y=2", "&lt;script&gt; \\<code>"])("keeps code punctuation literal through HTML mark boundaries: %s", value => {
    const document: Document = {type:"document",version:1,syntax:"compatible",body:[{type:"paragraph",children:[
      {type:"strong",value:"Before "},{type:"strong",children:[{type:"inlineCode",value}]},{type:"strong",value:" after *the note*."},
      {type:"text",value:" Then "},{type:"inlineCode",value:"token"},
      {type:"text",value:" literal data-* "},{type:"inlineCode",value:"fallback"},
      {type:"text",value:" then "},{type:"emphasis",value:"the note"},
    ]}]};
    const written = stringify(document), read = parse(written);
    expect(renderHtml(read)).toBe(renderHtml(document));
    expect(() => stringify(read)).not.toThrow();
  });

  it("keeps punctuation literal inside a native block without introducing visible escapes", () => {
    const document: Document = {type:"document",version:1,syntax:"compatible",body:[{type:"paragraph",attributes:{class:"note"},children:[
      {type:"strong",value:"**literal**"},{type:"inlineCode",value:"data-*"},
    ]}]};
    expect(renderHtml(parse(stringify(document)))).toBe(renderHtml(document));
  });

  it("keeps adjacent code spans from merging their fence runs", () => {
    const document: Document = {type:"document",version:1,syntax:"compatible",body:[{type:"paragraph",children:[
      {type:"inlineCode",value:"first"},{type:"inlineCode",value:" second "},{type:"inlineCode",value:"third"},
    ]}]};
    expect(renderHtml(parse(stringify(document)))).toBe(renderHtml(document));
  });
});
