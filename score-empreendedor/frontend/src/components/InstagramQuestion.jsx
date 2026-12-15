import { useEffect, useState } from "react";
import { lookupInstagram } from "../api.js";
import TextQuestion from "./TextQuestion.jsx";

// The Instagram link under "Em que locais você vende?". Once it looks like a
// profile, its public data is fetched (backend /social/instagram, cached), so
// the applicant sees what the team will see: followers and posts in the last
// 4 weeks, which is what D2 uses. Nothing is stored in the answers; the
// analysis reads the same cached profile.

export function handleFrom(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  let handle = s;
  const m = /instagram\.com\/([^/?#]+)/i.exec(s);
  if (m) handle = m[1];
  else if (/^https?:/i.test(s)) return null;
  handle = handle.replace(/^@/, "").toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(handle) && !["p", "reel", "reels", "stories", "explore"].includes(handle)
    ? handle
    : null;
}

const fmt = (n) => (n ?? 0).toLocaleString("pt-BR");

export default function InstagramQuestion(props) {
  const handle = handleFrom(props.value);
  const [state, setState] = useState({ handle: null });

  useEffect(() => {
    if (!handle) return undefined;
    let cancelled = false;
    // Wait for the typing to stop before asking (each new profile is a paid lookup).
    const t = setTimeout(() => {
      setState({ handle, loading: true });
      lookupInstagram(handle)
        .then((profile) => !cancelled && setState({ handle, profile }))
        .catch((err) => !cancelled && setState({ handle, error: err.status }));
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [handle]);

  const s = state.handle === handle ? state : {};
  return (
    <div className="flex flex-col gap-2">
      <TextQuestion {...props} />
      {handle && s.loading && <p className="m-0 text-[13px] text-ink-secondary">Procurando o perfil @{handle}…</p>}
      {handle && s.profile && (
        <div role="status" className="rounded-option bg-surface-container px-3 py-2 text-sm leading-5 text-ink">
          <strong className="font-medium">@{s.profile.handle}</strong>
          {s.profile.full_name ? ` · ${s.profile.full_name}` : ""}
          <span className="block text-[13px] text-ink-secondary">
            {s.profile.private
              ? "Perfil privado: a equipe não consegue ver os posts. Se puder, deixe o perfil do negócio público."
              : `${fmt(s.profile.followers)} seguidores · ${s.profile.posts_last_28_days} post(s) nas últimas 4 semanas`}
          </span>
        </div>
      )}
      {handle && s.error === 404 && (
        <p className="m-0 text-[13px] text-ink-secondary">Não encontramos o perfil @{handle}. Confira o nome.</p>
      )}
    </div>
  );
}
