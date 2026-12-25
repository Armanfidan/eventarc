import { ImagePlus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";

export const photoSrc = (value: string) =>
  value.startsWith("data:image/jpeg;base64,") ? value : `/api/v1/images/${value}`;

export function Cover({ image }: { image?: unknown }) {
  const id = useId();
  if (typeof image === "string" && image)
    return <img className="cover" alt="" src={photoSrc(image)} />;
  return (
    <svg
      className="cover"
      aria-hidden="true"
      viewBox="0 0 500 210"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={`${id}wash`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="light-dark(#edf2ff, #293658)" />
          <stop offset="1" stopColor="light-dark(#d2deff, #1d2640)" />
        </linearGradient>
        <pattern id={`${id}grid`} width="16" height="16" patternUnits="userSpaceOnUse">
          <path d="M16 0H0V16" fill="none" stroke="#849eee" strokeOpacity=".4" />
        </pattern>
      </defs>
      <rect width="500" height="210" fill={`url(#${id}wash)`} />
      <rect width="500" height="210" fill={`url(#${id}grid)`} />
      <g fill="none" stroke="#728cd9" opacity=".55">
        <path
          d="M0 170H500M0 54H500M150 0V210M365 0V210M36 0L476 210M380 0L230 210"
          strokeDasharray="5 5"
        />
        <circle cx="365" cy="170" r="148" />
        <circle cx="365" cy="170" r="116" />
        <path
          strokeWidth="1.5"
          d="M217 210V170a148 148 0 0 1 296 0M249 210V170a116 116 0 0 1 232 0v40M289 210V170a76 76 0 0 1 152 0v40"
        />
        <path d="M145 54h10m-5-5v10M140 170h20m-10-10v20M355 170h20m-10-10v20M360 54h10m-5-5v10M64 128h156m-156-4v8m156-8v8" />
      </g>
    </svg>
  );
}

async function encode(file: File, avatar: boolean) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw Error("Choose a JPEG, PNG or WebP up to 12 MB.");
  const source = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, (avatar ? 420 : 1600) / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Cannot load this image.");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.89, 0.78, 0.65, 0.5, 0.35]) {
      const value = canvas.toDataURL("image/jpeg", quality);
      if (value.length < (avatar ? 200000 : 800000)) return value;
    }
    throw Error("Try a smaller image.");
  } finally {
    source.close();
  }
}

export function PhotoInput({
  title,
  value,
  change,
  avatar = false,
  initials,
}: {
  title: string;
  value: string;
  change: (data: string) => void;
  avatar?: boolean;
  initials?: string;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="photoInput">
      <strong>{title}</strong>
      <div className="uploadRow">
        {avatar ? (
          <span className="avatar">
            {value ? <img src={photoSrc(value)} alt="Profile" /> : initials}
          </span>
        ) : (
          <div className="coverPreview">
            <Cover image={value} />
          </div>
        )}
        <div>
          <input
            hidden
            ref={input}
            type="file"
            aria-label={title}
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const field = e.currentTarget,
                file = field.files?.[0];
              if (!file) return;
              field.setCustomValidity("Preparing image");
              setBusy(true);
              setError("");
              try {
                const result = await encode(file, avatar);
                if (field.isConnected) change(result);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Unable to read image.");
              } finally {
                field.value = "";
                field.setCustomValidity("");
                setBusy(false);
              }
            }}
          />
          <button
            type="button"
            disabled={busy}
            className="outline"
            onClick={() => input.current?.click()}
          >
            <ImagePlus />
            {busy ? "Preparing…" : value ? "Change photo" : "Upload photo"}
          </button>
          {value && (
            <button
              type="button"
              disabled={busy}
              className="removePhoto"
              onClick={() => change("")}
            >
              <Trash2 />
              Remove
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
