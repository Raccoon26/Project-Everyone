type Incoming = Request & { cf?: { country?: unknown } };
const endpoint = "/api/locale-bootstrap";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const languageRegion = new Intl.DisplayNames(["en"], {
  type: "region",
  fallback: "none",
});
export default {
  fetch(request: Incoming) {
    if (new URL(request.url).pathname !== endpoint)
      return new Response(null, { status: 404, headers });
    if (request.method !== "GET")
      return new Response(null, {
        status: 405,
        headers: { ...headers, Allow: "GET" },
      });
    const value = request.cf?.country;
    const country =
      typeof value === "string" &&
      /^[A-Z]{2}$/.test(value) &&
      value !== "ZZ" &&
      languageRegion.of(value)
        ? value
        : null;
    return Response.json({ country }, { headers });
  },
};
