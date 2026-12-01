export const FREE_BOARDS = ['linkedin', 'indeed'] as const
export type FreeBoard = typeof FREE_BOARDS[number]

export const FREE_BOARD_NAMES: Record<FreeBoard, string> = {
  linkedin: 'LinkedIn Limited Listing',
  indeed: 'Indeed (organic)',
}

export const freeBoard = (value: string | undefined): FreeBoard | undefined => FREE_BOARDS.find(board => board === value)
export const feedPath = (board: FreeBoard) => `/jobs/feeds/${board}.xml`
export const feedApplyPath = (board: FreeBoard, slug: string) => `/jobs/${slug}/apply/${board}`
