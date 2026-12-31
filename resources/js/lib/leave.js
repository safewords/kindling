import { onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";

/**
 * Stand between unsaved work and a click that would throw it away: a link, the
 * Back button, a reload, a closed tab.
 *
 * `unsaved` says whether there is any. `ask` is called when there is and
 * somebody is going to another page; its answer, or what its promise comes to,
 * is whether they may.
 */
export function useLeaveGuard(unsaved, ask) {
  const stop = useRouter().beforeEach((to, from) => to.path === from.path || !unsaved() || ask());
  // The browser asks in its own words here; a page can only say that it should.
  const warn = (event) => {
    if (unsaved()) event.preventDefault();
  };
  window.addEventListener("beforeunload", warn);

  onBeforeUnmount(() => {
    stop();
    window.removeEventListener("beforeunload", warn);
  });
}
