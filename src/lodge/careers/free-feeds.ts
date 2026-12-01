export const FREE_BOARDS = ['linkedin', 'indeed'] as const
export type FreeBoard = typeof FREE_BOARDS[number]

export const FREE_FEEDS = {
  linkedin: { label: 'LinkedIn Limited Listing', tag: 'LinkedIn', path: '/jobs/feeds/linkedin.xml' },
  indeed: { label: 'Indeed (organic)', tag: 'Indeed', path: '/jobs/feeds/indeed.xml' },
} as const

export const boardFromTag = (tag: string | undefined, feed: string | undefined) =>
  feed === 'free' ? FREE_BOARDS.find(board => FREE_FEEDS[board].tag === tag) : undefined
export const taggedJobPath = (slug: string, board: FreeBoard) => '/jobs/' + slug + '?source=' + FREE_FEEDS[board].tag + '&feed=free'
