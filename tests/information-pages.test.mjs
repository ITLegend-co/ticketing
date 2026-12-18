import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read = path => readFileSync(new URL("../public/" + path, import.meta.url), "utf8");
const pages = ["home", "privacy", "terms"];
const origin = new URL("https://itlegend-co.github.io/ticketing/");

for (const [lang, suffix] of [["en", ""], ["ms", "-ms"]]) {
  for (const page of pages) {
    const file = page + suffix + ".html";
    test(file + " is public, self-contained and linked to the correct language and login", () => {
      const html = read(file);
      const here = new URL(file, origin);
      assert.ok(html.includes('<html lang="' + lang + '">'));
      assert.ok(html.includes('<link rel="canonical" href="' + here.href + '">'));
      assert.match(html, /<h1>[^]*?<\/h1>/);
      assert.match(html, /Mountain Torq/);
      assert.doesNotMatch(html, /<script|<iframe|<form|mailto:|tel:|@|firebasedatabase\.app|firebaseio\.com|script\.google\.com\/macros|AIza/iu);
      const links = [...html.matchAll(/<a [^>]*?href="([^"]+)"/g)].map(match => match[1]);
      for (const name of pages) assert.ok(links.includes(name + suffix + ".html"));
      assert.ok(links.includes(page + (suffix ? "" : "-ms") + ".html"));
      assert.ok(links.includes("./"));
      for (const link of links) {
        const url = new URL(link, here);
        if (url.href === origin.href) continue;
        if (url.origin !== origin.origin) {
          assert.ok(["https://developers.google.com", "https://myaccount.google.com"].includes(url.origin));
          continue;
        }
        assert.ok(url.href.startsWith(origin.href));
        const target = read(url.pathname.slice(origin.pathname.length));
        if (url.hash) assert.ok(target.includes('id="' + url.hash.slice(1) + '"'), link);
      }
      assert.ok(html.includes('href="helpdesk-info.css"'));
    });
  }
  test("Google disclosures and Drive archive notice: " + lang, () => {
    const policy = read("privacy" + suffix + ".html");
    for (const label of ["Google Calendar", "Gmail", "Google Drive", "Firebase", "GitHub Pages", "api-services-user-data-policy"]) {
      assert.ok(policy.includes(label), label);
    }
    assert.match(policy, /Google Drive archive|arkib Google Drive/);
  });
}
