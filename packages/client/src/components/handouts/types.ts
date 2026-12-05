export type HandoutView = {
  id: string;
  kind: "letter" | "image" | "map" | "item";
  title: string;
  body: string;
  signature: string;
  imageUrl: string | null;
  item: { slug: string; name: string; category: string; rarity: string | null; text: string; artUrl: string } | null;
  everyone: boolean;
  toNames: string[];
  shownOnTable: boolean;
  seen: boolean;
  seenCount?: number;
  toUserIds?: string[] | null;
  createdAt: string;
};
