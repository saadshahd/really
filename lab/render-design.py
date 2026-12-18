"""Render the design-check case set: UI mockups with deliberate defects.

Each image is a 480x360 PNG of a card, form, dialog or settings panel. The
script decides each defect before it draws, so every label is exact:
overlap (two text lines collide), low contrast (body text near the
background colour) and the primary button's box (or none).

Run from the repo root (macOS fonts):
  uv run --with pillow==13.0.0 python lab/render-design.py
Writes one PNG per case to lab/cases/design-check/ and the labels to
lab/cases/design-check.jsonl. The same seed gives the same files.
"""

import io
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 480, 360
N = 52
FONT = "/System/Library/Fonts/Helvetica.ttc"
title_font = ImageFont.truetype(FONT, 24, index=1)
body_font = ImageFont.truetype(FONT, 15)
button_font = ImageFont.truetype(FONT, 15, index=1)

INK = "#1f2937"
FAINT = "#d9dce1"  # about 1.4:1 on white
PRIMARY = ["#2563eb", "#16a34a", "#7c3aed", "#0f766e", "#c2410c"]
ACTIONS = ["Save", "Continue", "Sign in", "Confirm", "Send", "Publish", "Pay now"]
TITLES = [
    "Billing details",
    "Invite your team",
    "Delete project?",
    "Notifications",
    "Create an account",
    "Share this file",
    "Update available",
    "Payment method",
]
LINES = [
    "Changes apply to every member of this workspace.",
    "We send a receipt to the address on file.",
    "You can undo this for thirty days.",
    "Pick the people who should see this report.",
    "Your plan renews on the first of each month.",
    "Turn this off to stop daily summary emails.",
    "Files stay private until you share a link.",
]


def button(draw, x, y, label, colour):
    w = int(button_font.getlength(label)) + 36
    draw.rounded_rectangle((x, y, x + w, y + 38), 6, fill=colour)
    draw.text((x + 18, y + 10), label, font=button_font, fill="white")
    return (x, y, x + w, y + 38)


def secondary(draw, x, y, label):
    w = int(button_font.getlength(label)) + 36
    draw.rounded_rectangle((x, y, x + w, y + 38), 6, fill="white", outline="#9ca3af")
    draw.text((x + 18, y + 10), label, font=button_font, fill=INK)
    return w


def render(rng, layout, overlap, low, present):
    image = Image.new("RGB", (W, H), "#eef0f3")
    draw = ImageDraw.Draw(image)
    left, top, right, bottom = (
        (60, 50, 420, 310) if layout == "dialog" else (24, 24, 456, 336)
    )
    draw.rounded_rectangle(
        (left, top, right, bottom), 10, fill="white", outline="#d0d4da"
    )
    x = left + 24
    body = FAINT if low else INK
    draw.text((x, top + 24), rng.choice(TITLES), font=title_font, fill="#111827")
    lines = rng.sample(LINES, 3)
    ys = [top + 70, top + 94, top + 118]
    if overlap:
        ys[1] = ys[0] + 7  # the second line lands on the first
    if layout == "form":
        draw.text((x, ys[0]), lines[0], font=body_font, fill=body)
        draw.text((x, ys[1]), lines[1], font=body_font, fill=body)
        for i, (label, hint) in enumerate(
            [("Email", "you@example.com"), ("Name", "Ada Lovelace")]
        ):
            y = top + 128 + i * 58
            draw.text((x, y), label, font=body_font, fill="#374151")
            draw.rectangle((x, y + 20, right - 24, y + 50), outline="#9ca3af")
            draw.text((x + 8, y + 27), hint, font=body_font, fill="#4b5563")
    else:
        for line, y in zip(lines, ys):
            draw.text((x, y), line, font=body_font, fill=body)
    box = None
    if present:
        label = rng.choice(ACTIONS)
        w = int(button_font.getlength(label)) + 36
        by = bottom - 62
        if layout == "form":
            px = x
        else:
            px = right - 24 - w
            if layout != "settings":
                secondary(
                    draw,
                    px - 12 - int(button_font.getlength("Cancel")) - 36,
                    by,
                    "Cancel",
                )
        b = button(draw, px, by, label, rng.choice(PRIMARY))
        box = {
            "left": round(b[0] / W, 4),
            "top": round(b[1] / H, 4),
            "right": round(b[2] / W, 4),
            "bottom": round(b[3] / H, 4),
        }
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    return out.getvalue(), box


def main():
    rng = random.Random(20261217)
    overlaps = [True] * (N // 2) + [False] * (N // 2)
    lows = [True] * (N // 2) + [False] * (N // 2)
    presents = [True] * 42 + [False] * (N - 42)
    for column in (overlaps, lows, presents):
        rng.shuffle(column)
    layouts = ["card", "form", "dialog", "settings"]
    Path("lab/cases/design-check").mkdir(exist_ok=True)
    with open("lab/cases/design-check.jsonl", "w") as cases:
        for i in range(N):
            png, box = render(rng, layouts[i % 4], overlaps[i], lows[i], presents[i])
            id = f"design-{i + 1:03d}"
            image = f"design-check/{id}.png"
            Path("lab/cases", image).write_bytes(png)
            case = {
                "id": id,
                "input": {"image": image},
                "expected": {
                    "overlap": overlaps[i],
                    "lowContrast": lows[i],
                    "button": box,
                },
            }
            cases.write(json.dumps(case) + "\n")


main()
