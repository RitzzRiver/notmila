export type CardType =
  | 'note'
  | 'heading'
  | 'todo'
  | 'image'
  | 'link'
  | 'file'
  | 'color'
  | 'board'
  | 'section';

export interface Board {
  id: string;
  parentId: string | null;
  title: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Card {
  id: string;
  boardId: string;
  type: CardType;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  data: Record<string, any>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Asset {
  id: string;
  filename: string;
  originalName: string;
  mime: string;
  size: number;
  createdAt: number;
}

export interface ScanFolder {
  name: string;
  path: string;
  files: number;
  images: number;
  truncated: boolean;
}

export interface ScanResult {
  path: string;
  name: string;
  exists: boolean;
  error?: string;
  folders: ScanFolder[];
  rootFiles: number;
  rootImages: number;
  totalFiles: number;
  totalImages: number;
}

export interface ImportResult {
  targetBoardId: string;
  createdBoardIds: string[];
  boardsCreated: number;
  cardsCreated: number;
  filesCopied: number;
  skipped: number;
  truncated: boolean;
  warnings: string[];
}

export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  image?: string;
  siteName?: string;
}

export interface SearchResults {
  boards: Board[];
  cards: (Card & { boardTitle: string })[];
}

export interface TrashData {
  boards: (Board & { cardCount: number })[];
  cards: (Card & { boardTitle: string })[];
}

export const CARD_COLORS = [
  '#fffdf8',
  '#fff3c4',
  '#ffe0d3',
  '#ddf2e4',
  '#e9e1fa',
  '#ddeeff',
  '#ffe1ea',
  '#f1eee7',
];

export const BOARD_COLORS = [
  '#e2643b',
  '#7a9e7e',
  '#c9a227',
  '#6f86b8',
  '#a779b8',
  '#d17b8f',
  '#5f9ea0',
  '#8b8175',
];

export const COLOR_NAMES = ['Terracota', 'Salvia', 'Mostaza', 'Azul', 'Lavanda', 'Rosa', 'Teal', 'Piedra'];
