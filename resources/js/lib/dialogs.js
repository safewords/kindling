import { shallowReactive } from "vue";

/**
 * The open dialogs, the one on top last.
 *
 * A modal `<dialog>` is drawn above everything and makes the rest of the page
 * inert, so a notice left outside it could be neither seen nor dismissed. The
 * notices move into the top one.
 */
export const dialogs = shallowReactive([]);
