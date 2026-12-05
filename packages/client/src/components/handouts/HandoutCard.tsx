import type { HandoutView } from "./types";
import "./handouts.css";

/** One handout rendered in its physical form: parchment letter, framed picture, worn map, or item card. */
export function HandoutCard(props: { h: HandoutView; size?: "full" | "mini" }) {
  const h = props.h;
  const mini = props.size === "mini";
  if (h.kind === "letter") {
    return (
      <div className={`ho-letter${mini ? " mini" : ""}`}>
        {h.imageUrl && !mini && <img className="ho-letter-img" src={h.imageUrl} alt="" />}
        <h4 className="ho-letter-title">{h.title}</h4>
        <div className="ho-letter-body">
          {(mini ? h.body.slice(0, 160) + (h.body.length > 160 ? "…" : "") : h.body).split(/\n{2,}/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {h.signature && <p className="ho-letter-sig">{h.signature}</p>}
        {!mini && <span className="ho-seal-mark" aria-hidden />}
      </div>
    );
  }
  if (h.kind === "item" && h.item) {
    const it = h.item;
    return (
      <div className={`ho-item${mini ? " mini" : ""}${it.rarity ? ` r-${it.rarity.replace(" ", "-")}` : ""}`}>
        <img src={it.artUrl} alt="" />
        <div className="ho-item-body">
          <span className="ho-kicker">{[it.rarity, it.category.replace("-", " ")].filter(Boolean).join(" · ")}</span>
          <h4>{it.name}</h4>
          {!mini && <p className="ho-item-text">{it.text}</p>}
        </div>
      </div>
    );
  }
  return (
    <figure className={`ho-pic ${h.kind === "map" ? "ho-map" : "ho-frame"}${mini ? " mini" : ""}`}>
      {h.imageUrl ? <img src={h.imageUrl} alt={h.title} /> : <div className="ho-pic-missing">Image unavailable</div>}
      {h.kind === "map" && <span className="ho-compass" aria-hidden>✶</span>}
      <figcaption>
        <strong>{h.title}</strong>
        {!mini && h.body && <span>{h.body}</span>}
      </figcaption>
    </figure>
  );
}
