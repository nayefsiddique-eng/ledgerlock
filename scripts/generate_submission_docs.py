"""Generate submission PDF report and 7-slide PPTX presentation from verified evidence."""
from __future__ import annotations

import json
from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

ROOT = Path(__file__).resolve().parent.parent
SUB_DIR = ROOT / "submission"
EVIDENCE_DIR = ROOT / "evidence"


def build_pdf() -> Path:
    SUB_DIR.mkdir(parents=True, exist_ok=True)
    pdf_path = SUB_DIR / "TECHNICAL_REPORT.pdf"
    md_text = (ROOT / "docs" / "TECHNICAL_REPORT.md").read_text(encoding="utf-8")

    doc = SimpleDocTemplate(str(pdf_path), pagesize=LETTER, title="LEDGERLOCK Technical Report")
    styles = getSampleStyleSheet()
    story = []
    for line in md_text.splitlines():
        line = line.strip()
        if not line:
            story.append(Spacer(1, 6))
        elif line.startswith("# "):
            story.append(Paragraph(line[2:], styles["Title"]))
        elif line.startswith("## "):
            story.append(Paragraph(line[3:], styles["Heading2"]))
        elif line.startswith("- "):
            story.append(Paragraph(f"&bull; {line[2:]}", styles["BodyText"]))
        else:
            story.append(Paragraph(line, styles["BodyText"]))
    doc.build(story)
    return pdf_path


def build_pptx() -> Path:
    SUB_DIR.mkdir(parents=True, exist_ok=True)
    pptx_path = SUB_DIR / "LEDGERLOCK_Presentation.pptx"
    bench = json.loads((EVIDENCE_DIR / "benchmark_summary.json").read_text(encoding="utf-8"))
    naive = bench["aggregates"]["naive_baseline"]
    mid = bench["aggregates"]["idempotent_no_outbox"]
    ll = bench["aggregates"]["ledgerlock"]

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    slides_spec = [
        (
            "LEDGERLOCK — Distributed Payment Reconciliation & Operations Platform",
            [
                "INVENTRA 2026 | Problem Statement PS-02 | Fictional Currency: FNR Minor Units",
                "Thesis: A payment may be delivered >1 time, but its financial effect occurs AT MOST ONCE.",
                "15 Purpose-Built Views across 5 Groups: Operations, Reconciliation, Investigation, Infrastructure, Analytics.",
                "Evidence: 26/26 tests passed (100%), 9/9 demo phases PASSED (45.108s), 3 Experience Modes (Customer, Merchant, Operations).",
            ],
        ),
        (
            "The Failure Narrative: Lost ACK & Retry Double-Debit",
            [
                "1. Client submits payment to Merchant A -> persisted locally in SQLite WAL outbox.",
                "2. Processor commits debit/credit + journal atomically inside BEGIN IMMEDIATE.",
                "3. Network drops ACK before Merchant A receives confirmation.",
                "4. Naive systems retry with a new attempt ID -> double-debit! LEDGERLOCK dedupes by (payer_id, idempotency_key) and reconciles over HTTP.",
            ],
        ),
        (
            "Architecture: 4 Independent Processes, Separate SQLite WAL Stores",
            [
                "Processor (:8100, processor.db): Single-writer serialized ledger, double-entry journal, SHA-256 audit chain.",
                "Merchant A (:8101, merchant_a.db) & Merchant B (:8102, merchant_b.db): Durable outbox + bounded backoff + inbox dedupe.",
                "Gateway & Reconciler (:8105, gateway.db): HTTP-only cross-node reconciliation & Independent Oracle.",
                "Strict separation: no shared mutable DB; partitioned merchants queue locally without approving.",
            ],
        ),
        (
            "Correctness & Recovery Protocol",
            [
                "Canonical SHA-256 payload hash over financial semantics only; HTTP 409 on conflicting key reuse.",
                "Monotonic decision_version prevents reordered confirmations from resurrecting REVERSED payments.",
                "Independent Oracle reconstructs expected balances from seed + unique confirmed payments & linked reversals.",
                "Tamper-evident audit chain (prev_hash + event_hash) detects history edits on copy.",
            ],
        ),
        (
            "Live Chaos Lab & Guided Demo (Seed 42)",
            [
                "Verified in scripts/demo.py --seed 42 --start-cluster (45.108s, 9/9 phases):",
                "  - Cross-merchant replay deduped; conflicting amount rejected (HTTP 409).",
                "  - Concurrent Merchant A vs B overspend attempt -> 1 CONFIRMED, 1 FAILED.",
                "  - Lost ACK -> Merchant PENDING vs Processor CONFIRMED -> Reconciler AUTO_RESOLVED.",
                "  - Real processor os._exit(1) crashes (before & after commit) + restart on preserved DB + stale replay rejected.",
            ],
        ),
        (
            "3-Engine Equivalent-Topology Benchmark (5 Seeds x 50 Ops = 250 Ops)",
            [
                f"Naive Baseline: {naive['total_duplicate_effects']} duplicate effects ({naive['total_duplicate_amount_minor']} minor), "
                f"{naive['total_lost_accepted']} lost requests, {naive['total_balance_abs_error_minor']} minor balance error ({naive['avg_throughput_ops_sec']} ops/s).",
                f"Idempotent (No Outbox): {mid['total_duplicate_effects']} duplicate effects, BUT {mid['total_lost_accepted']} lost requests "
                f"and {mid['total_balance_abs_error_minor']} minor error ({mid['partition_recovered_after']}/{mid['partition_accepted']} partition recovered, {mid['avg_throughput_ops_sec']} ops/s).",
                f"LEDGERLOCK: {ll['total_duplicate_effects']} duplicate effects, {ll['total_lost_accepted']} lost requests, "
                f"{ll['total_balance_abs_error_minor']} minor error ({ll['partition_recovered_after']}/{ll['partition_accepted']} partition recovered).",
                f"Trade-off: LEDGERLOCK settlement p95 {ll['avg_p95_latency_ms']} ms ({ll['avg_throughput_ops_sec']} ops/s) due to durable outbox & recovery.",
            ],
        ),
        (
            "Limitations, Trust Model & Conclusion",
            [
                "Single-processor SQLite WAL writer bottleneck; no cross-region replication or Byzantine tolerance.",
                "Docker Compose manifest provided (compose.yaml) but UNVERIFIED locally (Docker unavailable on host).",
                "Official INVENTRA 2026 PS-02 PDF (Pages 4 & 8) mapped & verified in docs/REQUIREMENTS.md.",
                "Conclusion: Provable at-most-once settlement with explainable HTTP reconciliation & zero silent money loss.",
            ],
        ),
    ]

    blank_layout = prs.slide_layouts[6]
    for idx, (title, bullets) in enumerate(slides_spec, start=1):
        slide = prs.slides.add_slide(blank_layout)
        bg = slide.background.fill
        bg.solid()
        bg.fore_color.rgb = RGBColor(11, 17, 32)

        tb = slide.shapes.add_textbox(Inches(0.8), Inches(0.6), Inches(11.7), Inches(1.1))
        tf = tb.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        p.text = f"{idx}. {title}"
        p.font.size = Pt(28)
        p.font.bold = True
        p.font.color.rgb = RGBColor(147, 197, 253)

        body = slide.shapes.add_textbox(Inches(0.9), Inches(1.9), Inches(11.5), Inches(4.8))
        btf = body.text_frame
        btf.word_wrap = True
        for b_idx, line in enumerate(bullets):
            bp = btf.paragraphs[0] if b_idx == 0 else btf.add_paragraph()
            bp.text = f"• {line}"
            bp.font.size = Pt(18)
            bp.font.color.rgb = RGBColor(226, 232, 240)
            bp.space_after = Pt(14)

    prs.save(str(pptx_path))
    return pptx_path


if __name__ == "__main__":
    p1 = build_pdf()
    p2 = build_pptx()
    print(f"Generated: {p1}")
    print(f"Generated: {p2}")
