import { reactive, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

/**
 * Filters kept in the address, so a reload, Back and a shared link keep them.
 *
 *     const filters = useQuery({ search: "", tag: "" });
 *
 * One at its default is left out of the address.
 */
export function useQuery(defaults) {
  const route = useRoute();
  const router = useRouter();
  const page = route.path;
  const read = () => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, [route.query[key]].flat()[0] ?? value]));

  const state = reactive(read());
  watch(state, () => {
    router.replace({ query: Object.fromEntries(Object.entries(state).filter(([key, value]) => value !== defaults[key])) });
  });
  watch(
    () => route.query,
    () => route.path === page && Object.assign(state, read()),
  );
  return state;
}
