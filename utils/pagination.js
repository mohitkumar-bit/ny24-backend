export const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

/** Returns null for clients that do not ask for a page, which still get a plain list. */
export function getPageParams(query = {}) {
  if (query.page == null || query.page === "") return null;
  const page = Math.max(Math.trunc(Number(query.page)) || 1, 1);
  const limit = Math.min(
    Math.max(Math.trunc(Number(query.limit)) || DEFAULT_PAGE_SIZE, 1),
    MAX_PAGE_SIZE
  );
  return { page, limit, skip: (page - 1) * limit };
}

export function buildPage(items, total, { page, limit, skip }) {
  return { items, page, limit, total, hasMore: skip + limit < total };
}
