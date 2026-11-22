import { ImageResponse } from "next/og";

export const alt = "GRS Learning — Learn anything, anywhere";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        color: "#ffffff",
        background: "linear-gradient(135deg, #0c1024 0%, #171848 55%, #4f46e5 100%)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <div style={{ display: "flex", fontSize: 76, fontWeight: 900, letterSpacing: -5, color: "#a5a1ff" }}>GRS</div>
        <div style={{ display: "flex", width: 2, height: 66, backgroundColor: "#7772d8" }} />
        <div style={{ display: "flex", fontSize: 30, fontWeight: 700, letterSpacing: 5 }}>LEARNING</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ display: "flex", fontSize: 76, fontWeight: 800, lineHeight: 1.08, letterSpacing: -3 }}>
          Learn anything, anywhere.
        </div>
        <div style={{ display: "flex", fontSize: 32, color: "#d9dcff" }}>
          Practical courses for every step of your journey.
        </div>
      </div>
      <div style={{ display: "flex", width: 160, height: 8, borderRadius: 4, backgroundColor: "#a5a1ff" }} />
    </div>,
    size,
  );
}
