/**
 * Who may generate a world for a realm: its map editors (site admins, the founder, officers with the Map power), on
 * any realm but Ixnay. Pure, so the rule is tested apart from the page that applies it.
 */
interface WorldTabContext {
  isWorldMode: boolean;
  /** Site admin, or the realm's founder or an officer with the Map power */
  canEdit: boolean;
  isIxnay: boolean;
}

export function worldTabAvailable({ isWorldMode, canEdit, isIxnay }: WorldTabContext) {
  return isWorldMode && canEdit && !isIxnay;
}
