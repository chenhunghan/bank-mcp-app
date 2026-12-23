/** Forms from our own pages, read the same way on a person's own computer and on Cloudflare. */

/** The key's file has about 3,300 bytes, and nothing else comes near this */
export const MOST_BYTES = 64 * 1024;
/** In place of a form that was longer: only one with a file can be */
export const tooLarge = (): URLSearchParams => new URLSearchParams({ action: "file", large: "yes" });

/** All as text. A file becomes two fields: what's in it, and under "… name" what it's called. */
export async function readForm(sent: Request | Response): Promise<URLSearchParams> {
  const fields = new URLSearchParams();
  const form = await sent.formData().catch(() => undefined);
  for (const [name, value] of form ?? []) {
    fields.append(name, typeof value === "string" ? value : await value.text());
    if (typeof value !== "string") fields.append(`${name} name`, value.name);
  }
  return fields;
}
