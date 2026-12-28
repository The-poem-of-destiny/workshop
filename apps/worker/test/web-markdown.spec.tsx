import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown } from "../web/src/lib/markdown";

it("keeps Markdown text inert and renders one link for a linked URL", () => {
  const text = "<script>x</script>\n\n[bad](javascript:alert)\n\n[https://example.org/](https://example.org/)";
  const html = renderToStaticMarkup(<Markdown text={text} />);
  expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  expect(html.match(/<a\b/g)).toHaveLength(1);
  expect(html).toContain('href="https://example.org/"');
});
