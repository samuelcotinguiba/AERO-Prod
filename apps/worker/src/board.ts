/**
 * Board upkeep: archived cards are deleted for good ARCHIVE_DAYS after archiving.
 * Their comments go too (comments point at cards by id, without a foreign key); assignees and links
 * cascade. The activity history keeps its lines ("card archived"), which never hold the card's text.
 */
import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { schema, type Db } from "@aero/db";
import { archivePurgeBefore } from "@aero/board";

const { cards, comments } = schema;

export async function purgeArchivedCards(db: Db, now = new Date()) {
  const old = await db
    .select({ id: cards.id })
    .from(cards)
    .where(and(isNotNull(cards.archivedAt), lt(cards.archivedAt, archivePurgeBefore(now))))
    .limit(500);
  if (!old.length) return { deleted: 0 };
  const ids = old.map((c) => c.id);
  await db.transaction(async (tx) => {
    await tx.delete(comments).where(and(eq(comments.targetType, "card"), inArray(comments.targetId, ids)));
    await tx.delete(cards).where(inArray(cards.id, ids));
  });
  return { deleted: ids.length };
}
