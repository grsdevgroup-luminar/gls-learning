/** The privacy policy shares a page with the terms; this gives it its own link.
 *  A route handler, because redirect() in a page here is streamed after the
 *  loading screen and loses the #privacy jump. */
export function GET() {
  return new Response(null, { status: 307, headers: { Location: "/terms#privacy" } });
}
