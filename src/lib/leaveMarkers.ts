// People the signed-in person may mark leave for — set by admins in All Leaves → "Who can mark leave"
// (table leave_markers, TRILO_leave_markers.sql). Empty for everyone else.
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

export function useMyLeavePeople() {
  const { user } = useAuth();
  const { data = [] } = useQuery({
    queryKey: ["my-leave-people", user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("leave_markers").select("employee_id").eq("marker_id", user!.id);
      if (error) return [] as string[];                       // SQL not run yet
      return (data ?? []).map((r: any) => r.employee_id as string);
    },
  });
  return data;
}
