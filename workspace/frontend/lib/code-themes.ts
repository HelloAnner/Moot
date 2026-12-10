import type { ThemeRegistration } from "shiki/dist/core.mjs"

/**
 * Syntax colours from docs/design/moot-ui-mockup.html: code is grey text,
 * with keywords and names in full ink, strings in the amber text colour and
 * comments faded. No other hues.
 */
function mootTheme(name: string, type: "light" | "dark", c: { text: string; ink: string; string: string; comment: string }): ThemeRegistration {
  return {
    name,
    type,
    colors: { "editor.foreground": c.text, "editor.background": "#00000000" },
    settings: [
      { settings: { foreground: c.text } },
      { scope: ["comment", "punctuation.definition.comment"], settings: { foreground: c.comment, fontStyle: "italic" } },
      { scope: ["string", "string.quoted", "string.template", "markup.inline.raw"], settings: { foreground: c.string } },
      {
        scope: [
          "keyword", "storage", "storage.type", "storage.modifier", "constant", "constant.numeric", "constant.language",
          "variable.language", "entity.name", "entity.name.function", "entity.name.type", "entity.name.tag",
          "support.function", "support.type", "markup.heading", "markup.bold",
        ],
        settings: { foreground: c.ink },
      },
      { scope: ["markup.deleted"], settings: { foreground: c.comment } },
      { scope: ["markup.inserted"], settings: { foreground: c.ink } },
    ],
  }
}

export const mootLight = mootTheme("moot-light", "light", { text: "#5b606b", ink: "#15171c", string: "#a8650a", comment: "#8b909a" })
export const mootDark = mootTheme("moot-dark", "dark", { text: "#a2a5ad", ink: "#ececef", string: "#f5b544", comment: "#6d707a" })
