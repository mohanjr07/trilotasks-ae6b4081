// Subprojects of a payment request (under the project) and their sub-categories.
// The list lives in the database (payment_sub_projects, TRILO_payment_subproject_categories.sql) so
// admins and Anu can add / rename / delete them. Until that SQL is run, the fixed list below is used.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const SUB_PROJECTS = [
  { key: "electrical", label: "Electrical" },
  { key: "mechanical", label: "Mechanical" },
  { key: "consumables", label: "Consumables" },
  { key: "internal_transport", label: "Internal Transport" },
  { key: "external_transport", label: "External Transport" },
  { key: "production", label: "Production" },
] as const;
export type SubProject = string;
export type SubItem = { key: string; label: string; parent_key: string | null; sort: number };

/** labels seen so far (filled by useSubProjects), so subProjectLabel works anywhere */
const labels = new Map<string, SubItem>(SUB_PROJECTS.map((s, i) => [s.key, { key: s.key, label: s.label, parent_key: null, sort: i + 1 }]));
export const subProjectLabel = (k?: string | null) => (k ? labels.get(k)?.label ?? k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "");
/** current subprojects (top level), from the last load — for code that isn't a component */
export const subTops = () => [...labels.values()].filter((s) => !s.parent_key).sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
/** "Electrical › Cables" */
export const subPathLabel = (sub?: string | null, cat?: string | null) => [subProjectLabel(sub), cat ? subProjectLabel(cat) : ""].filter(Boolean).join(" › ");

export function useSubProjects() {
  const q = useQuery({
    queryKey: ["payment-sub-projects"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("payment_sub_projects").select("key, label, parent_key, sort").order("sort").order("label");
      if (error) return { missing: true, list: SUB_PROJECTS.map((s, i) => ({ key: s.key, label: s.label, parent_key: null, sort: i + 1 })) as SubItem[] };
      return { missing: false, list: (data ?? []) as SubItem[] };
    },
  });
  const list = q.data?.list ?? SUB_PROJECTS.map((s, i) => ({ key: s.key, label: s.label, parent_key: null, sort: i + 1 }));
  for (const s of list) labels.set(s.key, s);
  const tops = list.filter((s) => !s.parent_key);
  const childrenOf = (key?: string | null) => (key ? list.filter((s) => s.parent_key === key) : []);
  return { tops, childrenOf, list, missing: !!q.data?.missing, loading: q.isLoading };
}
