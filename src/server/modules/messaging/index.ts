/**
 * Messaging Domain Module Entrypoint
 */

export { createMessagingService } from "./service";
export { MAX_GROUP_PARTICIPANTS, MAX_MESSAGE_LENGTH } from "./contracts";
export { reactionsForViewer } from "./reactions";
export { MAX_MARK_READ_IDS } from "./message-operations";
export { resolveRecipient } from "./recipients";
