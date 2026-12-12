import type { PrincipalInfo } from "./types";
import { useEffect, useState } from "react";
export interface RoleDefinition {
  name: string;
  label: string;
  capability_roles: string[];
  enabled: boolean;
  revision: number;
  updated_by?: string;
  updated_at?: string;
}
export const BASE_ROLES = ["viewer", "editor", "approver", "admin"];
export function useRoleCatalog(token: string) {
  const [roles, setRoles] = useState<RoleDefinition[]>(
    BASE_ROLES.map((name) => ({
      name,
      label: name,
      capability_roles: [name],
      enabled: true,
      revision: 0,
    })),
  );
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const changed = () => setRevision((value) => value + 1);
    window.addEventListener("ovf:roles-changed", changed);
    return () => window.removeEventListener("ovf:roles-changed", changed);
  }, []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void fetch("/api/admin/roles", {
      headers: { Authorization: "Bearer " + token },
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 403) return [];
          throw new Error("Không tải được vai trò tùy chỉnh.");
        }
        return res.json() as Promise<RoleDefinition[]>;
      })
      .then((items) => {
        const names = new Map(
          BASE_ROLES.map((name) => [
            name,
            {
              name,
              label: name,
              capability_roles: [name],
              enabled: true,
              revision: 0,
            },
          ]),
        );
        for (const role of items) names.set(role.name, role);
        setRoles([...names.values()]);
        setError("");
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [token, revision]);
  return { roles, error };
}

export function principalRoles(
  principal: PrincipalInfo | null | undefined,
): string[] {
  return [
    ...new Set([
      ...(principal?.roles ?? []),
      ...(principal?.capability_roles ?? []),
    ]),
  ];
}
export function principalHasRole(
  principal: PrincipalInfo | null | undefined,
  role: string,
): boolean {
  return principalRoles(principal).includes(role);
}
