/**
 * Serialise data for an inline `<script>` (JSON-LD, hydration payloads).
 * `JSON.stringify` alone leaves `</script>` intact, so scraped text such as a
 * GitHub description could close the tag and inject markup. Escaping `<`, `>`
 * and `&` (plus the JS line/paragraph separators, code points 0x2028/0x2029)
 * keeps the payload inert and still valid JSON.
 */
const UNSAFE = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, "g");

export function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(UNSAFE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
