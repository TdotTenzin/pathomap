"""Pure GEO/omics helpers shared by the discovery and build scripts.

This module deliberately has no network or filesystem side effects. It covers
series-matrix parsing, sample classification, contrast construction, exact
gene-to-protein resolution, differential statistics and catalog validation so
each rule can be tested with small known-answer fixtures.
"""

from __future__ import annotations

import csv
import io
import math
import re
from collections import defaultdict
from typing import Any, Iterable, Mapping, Optional, Sequence

HOST_TAX_ID = 9606
# These constants encode the analysis policy: auto-confirm threshold, minimum test
# replicates, missingness cutoff, default FDR and log2FC thresholds.
MIN_AUTO_REPLICATES = 3
MIN_TEST_REPLICATES = 2
MAX_MISSING_FRACTION = 0.20
DEFAULT_FDR = 0.05
DEFAULT_LOG2FC = 1.0
ANALYSIS_VERSION = "1.0.0"

MISSING = {"", "na", "n/a", "nan", "null", "none", "---", "-"}

CASE_RE = re.compile(
    r"\b(?:infect(?:ed|ion)?|challeng(?:ed)?|inoculat(?:ed|ion)?|exposed)\b",
    re.IGNORECASE,
)
CONTROL_RE = re.compile(
    r"\b(?:mock(?:[- ]infected)?|uninfected|non[- ]?infected|naive|pbs|vehicle|untreated|medium|control)\b",
    re.IGNORECASE,
)
EXCLUDE_RE = re.compile(
    r"\b(?:vaccinat(?:ed|ion)?|antibod(?:y|ies)|knockout|knock[- ]?out|knockdown|"
    r"knock[- ]?down|sirna|sirna|shrna|overexpress(?:ed|ion)?|co[- ]?infection|recovery)\b",
    re.IGNORECASE,
)
TIMEPOINT_RE = re.compile(
    r"(?<!\d)(\d+(?:\.\d+)?)\s*(hpi|dpi|h|hr|hrs|hour|hours|d|day|days)\b"
    r"(?:\s*(?:pi|post[- ]infection))?",
    re.IGNORECASE,
)


def clean(value: Any) -> Optional[str]:
    """Return a trimmed value, or None for a placeholder."""
    if value is None:
        return None
    text = str(value).strip()
    return None if text.lower() in MISSING else text


def split_multi(value: Any) -> list[str]:
    """Split GEO multi-value fields without inventing identifiers."""
    text = clean(value)
    if not text:
        return []
    return [part.strip() for part in re.split(r"\s*///\s*", text) if part.strip()]


def _add_field(target: dict[str, Any], key: str, value: Any) -> None:
    # Repeated values are collected into a list; single values remain scalar.
    value = clean(value)
    if value is None:
        return
    if key in target and target[key] not in (value, None):
        target[key] = [target[key], value] if not isinstance(target[key], list) else [*target[key], value]
    else:
        target[key] = value


def _series_value(series: Mapping[str, Any], key: str, default: Any = None) -> Any:
    value = series.get(key, default)
    if isinstance(value, list):
        return value[0] if value else default
    return value


def _parse_characteristic(value: str) -> tuple[Optional[str], Optional[str]]:
    text = clean(value)
    if not text:
        return None, None
    if ":" not in text:
        return None, text
    key, raw = text.split(":", 1)
    return clean(key), clean(raw)


def parse_series_matrix(text: str) -> dict[str, Any]:
    """Parse a GEO series-matrix text file.

    Missing values remain None. The table header is authoritative for sample
    order; sample metadata is aligned by that order.
    """
    series: dict[str, Any] = {}
    sample_rows: dict[str, list[list[str]]] = defaultdict(list)
    table_lines: list[str] = []
    in_table = False

    for raw_line in str(text).splitlines():
        line = raw_line.rstrip("\r")
        if line.startswith("!series_matrix_table_begin"):
            in_table = True
            continue
        if line.startswith("!series_matrix_table_end"):
            break
        if in_table:
            table_lines.append(line)
            continue
        if not line.startswith("!"):
            continue
        row = next(csv.reader([line], delimiter="\t"))
        key = row[0].lstrip("!").strip()
        values = [clean(value) or "" for value in row[1:]]
        if key.startswith("Series_"):
            field = key[len("Series_"):]
            value: Any = values[0] if len(values) == 1 else values
            # Series_* rows merge repeated values into lists.
            if field in series:
                existing = series[field]
                series[field] = (existing if isinstance(existing, list) else [existing]) + values
            else:
                series[field] = value
        elif key.startswith("Sample_"):
            field = key[len("Sample_"):]
            # Strip the common _ch1 suffix for stable field names.
            field = re.sub(r"_ch\d+$", "", field)
            # Sample_* rows stay as separate per-sample rows.
            sample_rows[field].append(values)

    sample_count = 0
    for rows in sample_rows.values():
        sample_count = max(sample_count, max((len(row) for row in rows), default=0))

    samples: list[dict[str, Any]] = []
    for index in range(sample_count):
        characteristics: dict[str, Any] = {}
        characteristic_rows = sample_rows.get("characteristics", [])
        for row in characteristic_rows:
            if index >= len(row):
                continue
            key, value = _parse_characteristic(row[index])
            if key and value:
                if key in characteristics:
                    existing = characteristics[key]
                    characteristics[key] = (
                        [existing, value] if not isinstance(existing, list) else [*existing, value]
                    )
                else:
                    characteristics[key] = value

        def field(name: str) -> Optional[str]:
            rows = sample_rows.get(name, [])
            for row in rows:
                if index < len(row) and clean(row[index]):
                    return clean(row[index])
            return None

        samples.append(
            {
                "geo_sample_accession": field("geo_accession"),
                "title": field("title"),
                "source_name": field("source_name"),
                "organism": field("organism"),
                "treatment_protocol": field("treatment_protocol"),
                "characteristics": characteristics,
            }
        )

    table_sample_ids: list[str] = []
    feature_values: dict[str, dict[str, Optional[float]]] = {}
    if table_lines:
        reader = csv.reader(io.StringIO("\n".join(table_lines)), delimiter="\t")
        header: Optional[list[str]] = None
        for row in reader:
            if not row or not any(clean(value) for value in row):
                continue
            if header is None:
                header = [clean(value) or "" for value in row]
                # A few matrices use ID instead of ID_REF.
                if len(row) < 2:
                    continue
                table_sample_ids = header[1:]
                continue
            probe = clean(row[0]) if row else None
            if not probe:
                continue
            values: dict[str, Optional[float]] = {}
            for sample_id, raw in zip(table_sample_ids, row[1:]):
                text_value = clean(raw)
                if text_value is None:
                    values[sample_id] = None
                    continue
                try:
                    number = float(text_value)
                except ValueError:
                    values[sample_id] = None
                    continue
                values[sample_id] = number if math.isfinite(number) else None
            feature_values[probe] = values

    platform_ids: list[str] = []
    platform_field = series.get("platform_id")
    if isinstance(platform_field, list):
        for item in platform_field:
            platform_ids.extend(split_multi(item))
    elif platform_field:
        platform_ids = split_multi(platform_field)

    pubmed_ids: list[str] = []
    pubmed_field = series.get("pubmed_id")
    if isinstance(pubmed_field, list):
        for item in pubmed_field:
            pubmed_ids.extend(split_multi(item))
    elif pubmed_field:
        pubmed_ids = split_multi(pubmed_field)

    return {
        "series": series,
        "study": {
            "title": _series_value(series, "title"),
            "summary": _series_value(series, "summary"),
            "overall_design": _series_value(series, "overall_design"),
            "type": _series_value(series, "type"),
            "platform_ids": platform_ids,
            "pubmed_ids": pubmed_ids,
            "submission_date": _series_value(series, "submission_date"),
            "last_update": _series_value(series, "last_update_date"),
        },
        "samples": samples,
        "table_sample_ids": table_sample_ids,
        "feature_values": feature_values,
    }


def parse_platform_annotation(text: str) -> dict[str, dict[str, Optional[str]]]:
    """Parse a GEO GPL annotation file into probe-level identifiers."""
    lines = str(text).splitlines()
    header: Optional[list[str]] = None
    header_index = -1
    for index, line in enumerate(lines):
        if not line or line.startswith("#"):
            continue
        row = next(csv.reader([line], delimiter="\t"))
        lowered = [cell.strip().lower() for cell in row]
        if lowered and lowered[0] in {"id", "id_ref"}:
            header = lowered
            header_index = index
            break
    if header is None:
        return {}

    def find(*names: str) -> Optional[int]:
        for name in names:
            if name in header:
                return header.index(name)
        return None

    id_col = 0
    symbol_col = find("gene symbol", "symbol", "gene_symbol")
    entrez_col = find("entrez_gene_id", "entrez gene", "entrez_gene", "gene id", "gene_id")
    ensembl_col = find("ensembl", "ensembl_id", "ensembl gene id")
    annotation: dict[str, dict[str, Optional[str]]] = {}

    reader = csv.reader(io.StringIO("\n".join(lines[header_index + 1:])), delimiter="\t")
    for row in reader:
        if not row:
            continue
        probe = clean(row[id_col]) if len(row) > id_col else None
        if not probe:
            continue
        symbol = clean(row[symbol_col]) if symbol_col is not None and len(row) > symbol_col else None
        entrez = clean(row[entrez_col]) if entrez_col is not None and len(row) > entrez_col else None
        ensembl = clean(row[ensembl_col]) if ensembl_col is not None and len(row) > ensembl_col else None
        annotation[probe] = {
            "gene_symbol": symbol,
            "entrez_id": entrez,
            "ensembl_id": ensembl,
        }
    return annotation


def _text_for_sample(sample: Mapping[str, Any]) -> str:
    values = [
        sample.get("title"),
        sample.get("source_name"),
        sample.get("treatment_protocol"),
    ]
    characteristics = sample.get("characteristics") or {}
    if isinstance(characteristics, Mapping):
        for key, value in characteristics.items():
            values.append(key)
            if isinstance(value, list):
                values.extend(value)
            else:
                values.append(value)
    return " ".join(str(value) for value in values if value)


def _characteristic(sample: Mapping[str, Any], *needles: str) -> Optional[str]:
    characteristics = sample.get("characteristics") or {}
    if not isinstance(characteristics, Mapping):
        return None
    for key, value in characteristics.items():
        lowered = str(key).lower()
        if any(needle in lowered for needle in needles):
            if isinstance(value, list):
                return clean(value[0])
            return clean(value)
    return None


def extract_timepoint(text: str) -> Optional[str]:
    match = TIMEPOINT_RE.search(text or "")
    if not match:
        return None
    number, unit = match.group(1), match.group(2).lower()
    normalized = "h" if unit.startswith("h") else "d"
    return f"{number} {normalized}"


def derive_sample_fields(sample: Mapping[str, Any]) -> dict[str, Any]:
    """Derive normalized condition metadata while preserving raw characteristics."""
    result = dict(sample)
    text = _text_for_sample(sample)
    result["condition_role"] = "unknown"
    result["infection_status"] = "unknown"
    result["condition_label"] = None
    result["timepoint"] = extract_timepoint(text)
    result["tissue"] = _characteristic(sample, "tissue", "organ")
    result["cell_type"] = _characteristic(sample, "cell type", "cell_type", "celltype")
    result["genotype"] = _characteristic(sample, "genotype", "strain", "background")
    result["treatment"] = _characteristic(sample, "treatment", "compound", "drug")
    result["donor_id"] = _characteristic(sample, "donor", "patient", "subject", "individual", "pair")
    result["replicate"] = _characteristic(sample, "replicate", "replicate number")
    result["included"] = True
    result["exclusion_reason"] = None

    if EXCLUDE_RE.search(text):
        result["condition_role"] = "exclude"
        result["infection_status"] = "other"
        result["condition_label"] = "excluded"
        result["included"] = False
        result["exclusion_reason"] = "Excluded treatment or perturbation term in GEO metadata."
        return result

    if CONTROL_RE.search(text):
        lowered = text.lower()
        if re.search(r"\buninfected\b|\bnon[- ]?infected\b|\bnaive\b", lowered):
            status = "uninfected_control"
        elif re.search(r"\bvehicle\b|\bpbs\b|\bmock\b", lowered):
            status = "mock_control"
        elif re.search(r"\buntreated\b", lowered):
            status = "treated_control"
        else:
            status = "mock_control"
        result["condition_role"] = "control"
        result["infection_status"] = status
        result["condition_label"] = status
        return result

    if CASE_RE.search(text):
        result["condition_role"] = "case"
        result["infection_status"] = "infected"
        result["condition_label"] = "infected"
        return result

    result["included"] = False
    result["exclusion_reason"] = "No unambiguous infected/control label in GEO metadata."
    return result


def _covariate_key(sample: Mapping[str, Any]) -> tuple[Any, ...]:
    return (
        sample.get("pathogen_entity_id"),
        sample.get("timepoint"),
        sample.get("tissue"),
        sample.get("cell_type"),
        sample.get("genotype"),
        sample.get("treatment"),
    )


def _pathogen_from_samples(samples: Sequence[Mapping[str, Any]]) -> Optional[str]:
    # A pathogen is returned only when all samples agree; mixed groups get None.
    values = {sample.get("pathogen_entity_id") for sample in samples if sample.get("pathogen_entity_id")}
    return next(iter(values)) if len(values) == 1 else None


def _contrast_record(
    study_id: str,
    name: str,
    case_samples: Sequence[Mapping[str, Any]],
    control_samples: Sequence[Mapping[str, Any]],
    *,
    source: str,
    status: str,
    pairing: str = "unpaired",
    pairing_factor: Optional[str] = None,
    contrast_type: str = "other",
    warnings: Optional[list[str]] = None,
) -> dict[str, Any]:
    first = case_samples[0] if case_samples else {}
    return {
        "entity_id": None,
        "omics_id": study_id,
        "name": name,
        "contrast_type": contrast_type,
        "case_label": first.get("condition_label") or "case",
        "control_label": (control_samples[0].get("condition_label") if control_samples else None) or "control",
        "case_sample_ids": [sample.get("entity_id") for sample in case_samples if sample.get("entity_id")],
        "control_sample_ids": [sample.get("entity_id") for sample in control_samples if sample.get("entity_id")],
        "pairing": pairing,
        "pairing_factor": pairing_factor,
        "pathogen_entity_id": _pathogen_from_samples([*case_samples, *control_samples]),
        "timepoint": first.get("timepoint"),
        "tissue": first.get("tissue"),
        "cell_type": first.get("cell_type"),
        "min_replicates": MIN_TEST_REPLICATES,
        "status": status,
        "method": "paired_t_test" if pairing == "paired" else "welch_t_test",
        "parameters": {
            "fdr": DEFAULT_FDR,
            "log2fc_threshold": DEFAULT_LOG2FC,
            "missing_fraction_limit": MAX_MISSING_FRACTION,
        },
        "source": source,
        "warnings": list(warnings or []),
    }


def build_contrasts(
    study_id: str,
    samples: Sequence[Mapping[str, Any]],
    overrides: Optional[Sequence[Mapping[str, Any]]] = None,
    *,
    matrix_supported: bool = True,
) -> list[dict[str, Any]]:
    """Build confirmed and candidate infected/control contrasts.

    Automatic confirmation requires at least three samples per group. A manual
    override can confirm a contrast with fewer samples, but never fewer than
    two per group.
    """
    by_accession = {sample.get("geo_sample_accession"): sample for sample in samples}
    contrasts: list[dict[str, Any]] = []

    for override in overrides or []:
        case_samples = [by_accession[value] for value in override.get("case", []) if value in by_accession]
        control_samples = [by_accession[value] for value in override.get("control", []) if value in by_accession]
        missing = [value for value in [*override.get("case", []), *override.get("control", [])] if value not in by_accession]
        warnings = [f"Override references {len(missing)} sample(s) absent from the GEO matrix."] if missing else []
        if not case_samples or not control_samples:
            status = "failed"
            warnings.append("Override does not resolve to both case and control samples.")
        elif len(case_samples) < MIN_TEST_REPLICATES or len(control_samples) < MIN_TEST_REPLICATES:
            status = "insufficient_replicates"
        elif not matrix_supported:
            status = "unsupported_matrix"
        else:
            status = "confirmed"
        contrast = _contrast_record(
            study_id,
            override.get("name") or "Curated contrast",
            case_samples,
            control_samples,
            source="override",
            status=status,
            pairing=override.get("pairing", "unpaired"),
            pairing_factor=override.get("pairing_factor"),
            contrast_type=override.get("contrast_type", "other"),
            warnings=warnings,
        )
        # Curated covariate labels override the first sample value.
        for field in ("timepoint", "tissue", "cell_type"):
            if override.get(field):
                contrast[field] = override[field]
        if override.get("pathogen_entity_id"):
            contrast["pathogen_entity_id"] = override["pathogen_entity_id"]
        contrasts.append(contrast)

    # A curated override set is authoritative for the study: do not additionally
    # emit auto contrasts over the same samples, which would double-count tests.
    if overrides:
        return contrasts

    eligible = [
        sample
        for sample in samples
        if sample.get("included") is not False
        and sample.get("condition_role") in {"case", "control"}
    ]
    grouped: dict[tuple[Any, ...], list[Mapping[str, Any]]] = defaultdict(list)
    for sample in eligible:
        grouped[_covariate_key(sample)].append(sample)

    for key, group in grouped.items():
        cases: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
        controls: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
        for sample in group:
            label = sample.get("condition_label") or sample.get("infection_status") or "unknown"
            (cases if sample.get("condition_role") == "case" else controls)[label].append(sample)
        # Automatic contrasts are emitted per case-label x control-label pair.
        # Each pair stays within one covariate-matched group.
        for case_label, case_samples in cases.items():
            for control_label, control_samples in controls.items():
                if not matrix_supported:
                    status = "unsupported_matrix"
                elif (
                    len(case_samples) >= MIN_AUTO_REPLICATES
                    and len(control_samples) >= MIN_AUTO_REPLICATES
                ):
                    status = "confirmed"
                else:
                    status = "insufficient_replicates"
                contrasts.append(
                    _contrast_record(
                        study_id,
                        f"{case_label} vs {control_label}",
                        case_samples,
                        control_samples,
                        source="auto",
                        status=status,
                        contrast_type="pathogen_vs_mock" if "mock" in str(control_label) else "infected_vs_uninfected",
                    )
                )
    return contrasts


# ---------------------------------------------------------------------------
# Statistics
# ---------------------------------------------------------------------------

def mean(values: Sequence[float]) -> Optional[float]:
    numbers = [value for value in values if isinstance(value, (int, float)) and math.isfinite(value)]
    return sum(numbers) / len(numbers) if numbers else None


def sample_variance(values: Sequence[float]) -> Optional[float]:
    numbers = [value for value in values if isinstance(value, (int, float)) and math.isfinite(value)]
    if len(numbers) < 2:
        return None
    average = sum(numbers) / len(numbers)
    return sum((value - average) ** 2 for value in numbers) / (len(numbers) - 1)


# Standard Numerical Recipes/Lentz continued-fraction evaluation for the incomplete beta function.
def _betacf(a: float, b: float, x: float) -> float:
    """Continued fraction for the regularized incomplete beta function."""
    max_iterations = 200
    epsilon = 3.0e-14
    fpmin = 1.0e-300
    qab = a + b
    qap = a + 1.0
    qam = a - 1.0
    c = 1.0
    d = 1.0 - qab * x / qap
    if abs(d) < fpmin:
        d = fpmin
    d = 1.0 / d
    h = d
    for m in range(1, max_iterations + 1):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        if abs(d) < fpmin:
            d = fpmin
        c = 1.0 + aa / c
        if abs(c) < fpmin:
            c = fpmin
        d = 1.0 / d
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        if abs(d) < fpmin:
            d = fpmin
        c = 1.0 + aa / c
        if abs(c) < fpmin:
            c = fpmin
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < epsilon:
            break
    return h


def _regularized_incomplete_beta(a: float, b: float, x: float) -> float:
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    log_term = (
        math.lgamma(a + b)
        - math.lgamma(a)
        - math.lgamma(b)
        + a * math.log(x)
        + b * math.log(1.0 - x)
    )
    term = math.exp(log_term)
    if x < (a + 1.0) / (a + b + 2.0):
        return term * _betacf(a, b, x) / a
    return 1.0 - term * _betacf(b, a, 1.0 - x) / b


def student_t_two_sided_p(statistic: float, degrees_of_freedom: float) -> float:
    """Exact two-sided Student t p-value via the incomplete beta function."""
    if not math.isfinite(statistic) or not math.isfinite(degrees_of_freedom) or degrees_of_freedom <= 0:
        return 1.0
    x = degrees_of_freedom / (degrees_of_freedom + statistic * statistic)
    p = _regularized_incomplete_beta(degrees_of_freedom / 2.0, 0.5, x)
    return min(1.0, max(0.0, p))


def welch_ttest(case_values: Sequence[float], control_values: Sequence[float]) -> dict[str, Optional[float]]:
    case = [value for value in case_values if isinstance(value, (int, float)) and math.isfinite(value)]
    control = [value for value in control_values if isinstance(value, (int, float)) and math.isfinite(value)]
    if len(case) < 2 or len(control) < 2:
        return {"statistic": None, "p_value": None, "degrees_of_freedom": None, "reliable": False}
    case_mean = mean(case)
    control_mean = mean(control)
    case_var = sample_variance(case)
    control_var = sample_variance(control)
    if case_mean is None or control_mean is None or case_var is None or control_var is None:
        return {"statistic": None, "p_value": None, "degrees_of_freedom": None, "reliable": False}
    denominator = math.sqrt(case_var / len(case) + control_var / len(control))
    if denominator == 0.0:
        return {
            "statistic": None,
            "p_value": 1.0 if case_mean == control_mean else None,
            "degrees_of_freedom": None,
            "reliable": False,
        }
    statistic = (case_mean - control_mean) / denominator
    numerator = (case_var / len(case) + control_var / len(control)) ** 2
    denominator_df = (
        (case_var / len(case)) ** 2 / (len(case) - 1)
        + (control_var / len(control)) ** 2 / (len(control) - 1)
    )
    if denominator_df <= 0:
        return {"statistic": statistic, "p_value": None, "degrees_of_freedom": None, "reliable": False}
    df = numerator / denominator_df
    return {
        "statistic": statistic,
        "p_value": student_t_two_sided_p(statistic, df),
        "degrees_of_freedom": df,
        "reliable": True,
    }


def paired_ttest(case_values: Sequence[float], control_values: Sequence[float]) -> dict[str, Optional[float]]:
    differences = [
        case - control
        for case, control in zip(case_values, control_values)
        if isinstance(case, (int, float))
        and isinstance(control, (int, float))
        and math.isfinite(case)
        and math.isfinite(control)
    ]
    if len(differences) < 2:
        return {"statistic": None, "p_value": None, "degrees_of_freedom": None, "reliable": False}
    average = mean(differences)
    variance = sample_variance(differences)
    if average is None or variance is None:
        return {"statistic": None, "p_value": None, "degrees_of_freedom": None, "reliable": False}
    if variance == 0.0:
        return {
            "statistic": None,
            "p_value": 1.0 if average == 0 else None,
            "degrees_of_freedom": None,
            "reliable": False,
        }
    statistic = average / math.sqrt(variance / len(differences))
    df = len(differences) - 1
    return {
        "statistic": statistic,
        "p_value": student_t_two_sided_p(statistic, df),
        "degrees_of_freedom": df,
        "reliable": True,
    }


def benjamini_hochberg(p_values: Sequence[Optional[float]]) -> list[Optional[float]]:
    """Return BH-adjusted q-values in input order; None stays None."""
    indexed = [(index, value) for index, value in enumerate(p_values) if value is not None]
    if not indexed:
        return [None for _ in p_values]
    indexed.sort(key=lambda item: item[1])
    total = len(indexed)
    adjusted: list[Optional[float]] = [None for _ in p_values]
    running = 1.0
    # The backward pass enforces monotone non-decreasing q-values.
    for rank in range(total, 0, -1):
        index, p_value = indexed[rank - 1]
        running = min(running, p_value * total / rank)
        adjusted[index] = min(1.0, max(0.0, running))
    return adjusted


def _median(values: Sequence[float]) -> Optional[float]:
    numbers = sorted(value for value in values if isinstance(value, (int, float)) and math.isfinite(value))
    if not numbers:
        return None
    middle = len(numbers) // 2
    if len(numbers) % 2:
        return numbers[middle]
    return (numbers[middle - 1] + numbers[middle]) / 2.0


def collapse_features(features: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Collapse probes to genes by per-sample median and retain mapping conflicts."""
    grouped: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for feature in features:
        gene_key = clean(feature.get("gene_key"))
        if gene_key:
            grouped[gene_key].append(feature)

    collapsed: list[dict[str, Any]] = []
    for gene_key, probes in grouped.items():
        sample_values: dict[str, list[float]] = defaultdict(list)
        protein_ids = set()
        symbols = set()
        entrez_ids = set()
        for probe in probes:
            if probe.get("protein_entity_id"):
                protein_ids.add(probe["protein_entity_id"])
            if probe.get("gene_symbol"):
                symbols.add(probe["gene_symbol"])
            if probe.get("entrez_id"):
                entrez_ids.add(probe["entrez_id"])
            for sample_id, value in (probe.get("values") or {}).items():
                if isinstance(value, (int, float)) and math.isfinite(value):
                    sample_values[sample_id].append(float(value))
        values = {sample_id: _median(numbers) for sample_id, numbers in sample_values.items()}
        values = {sample_id: value for sample_id, value in values.items() if value is not None}
        # mapping_status is resolved only when all probes agree on one protein.
        mapping_status = "resolved" if len(protein_ids) == 1 else ("ambiguous" if len(protein_ids) > 1 else "unmapped")
        collapsed.append(
            {
                "gene_key": gene_key,
                "gene_symbol": sorted(symbols)[0] if len(symbols) == 1 else None,
                "entrez_id": sorted(entrez_ids)[0] if len(entrez_ids) == 1 else None,
                "protein_entity_id": next(iter(protein_ids)) if len(protein_ids) == 1 else None,
                "mapping_status": mapping_status,
                "probe_count": len(probes),
                "values": values,
            }
        )
    return collapsed


def calculate_contrast(
    contrast: Mapping[str, Any],
    samples: Sequence[Mapping[str, Any]],
    features: Sequence[Mapping[str, Any]],
    *,
    transform: str = "none",
) -> dict[str, Any]:
    """Calculate one confirmed contrast with BH correction across tested genes."""
    by_id = {sample.get("entity_id"): sample for sample in samples}
    case_ids = [sample_id for sample_id in contrast.get("case_sample_ids", []) if sample_id in by_id]
    control_ids = [sample_id for sample_id in contrast.get("control_sample_ids", []) if sample_id in by_id]
    warnings: list[str] = []
    if len(case_ids) < MIN_TEST_REPLICATES or len(control_ids) < MIN_TEST_REPLICATES:
        return {"status": "insufficient_replicates", "results": [], "warnings": ["Fewer than two samples per group."], "n_tested": 0}

    pairs: list[tuple[str, str]] = []
    if contrast.get("pairing") == "paired":
        case_by_donor = {
            by_id[sample_id].get("donor_id"): sample_id
            for sample_id in case_ids
            if by_id[sample_id].get("donor_id")
        }
        control_by_donor = {
            by_id[sample_id].get("donor_id"): sample_id
            for sample_id in control_ids
            if by_id[sample_id].get("donor_id")
        }
        shared = sorted(set(case_by_donor) & set(control_by_donor))
        pairs = [(case_by_donor[donor], control_by_donor[donor]) for donor in shared]
        if len(pairs) < MIN_TEST_REPLICATES:
            return {
                "status": "failed",
                "results": [],
                "warnings": ["Paired design declared but fewer than two complete donor pairs were found."],
                "n_tested": 0,
            }
        warnings.append(f"Paired analysis used {len(pairs)} complete donor pair(s).")

    rows: list[dict[str, Any]] = []
    p_values: list[Optional[float]] = []
    for feature in features:
        if not feature.get("gene_key"):
            continue
        values = feature.get("values") or {}
        if contrast.get("pairing") == "paired":
            case_values = [values.get(case_id) for case_id, _ in pairs]
            control_values = [values.get(control_id) for _, control_id in pairs]
            # Paired missingness is counted over both values in each complete donor pair.
            missing_fraction = sum(value is None for value in [*case_values, *control_values]) / (2 * len(pairs))
        else:
            case_values = [values.get(sample_id) for sample_id in case_ids]
            control_values = [values.get(sample_id) for sample_id in control_ids]
            # Unpaired missingness is counted over all case and control samples.
            missing_fraction = (
                sum(value is None for value in case_values) + sum(value is None for value in control_values)
            ) / (len(case_values) + len(control_values))
        if missing_fraction > MAX_MISSING_FRACTION:
            continue
        usable_case = [value for value in case_values if isinstance(value, (int, float)) and math.isfinite(value)]
        usable_control = [value for value in control_values if isinstance(value, (int, float)) and math.isfinite(value)]
        if len(usable_case) < MIN_TEST_REPLICATES or len(usable_control) < MIN_TEST_REPLICATES:
            continue
        stats = (
            paired_ttest(usable_case, usable_control)
            if contrast.get("pairing") == "paired"
            else welch_ttest(usable_case, usable_control)
        )
        case_mean = mean(usable_case)
        control_mean = mean(usable_control)
        if case_mean is None or control_mean is None or stats["p_value"] is None:
            continue
        log2_fold_change = case_mean - control_mean
        rows.append(
            {
                "gene_key": feature["gene_key"],
                "gene_symbol": feature.get("gene_symbol"),
                "entrez_id": feature.get("entrez_id"),
                "protein_entity_id": feature.get("protein_entity_id"),
                "probe_count": feature.get("probe_count"),
                "log2_fold_change": log2_fold_change,
                "mean_case": case_mean,
                "mean_control": control_mean,
                "statistic": stats["statistic"],
                "p_value": stats["p_value"],
                "q_value": None,
                "direction": "unchanged",
                "significant": False,
                "n_case": len(usable_case),
                "n_control": len(usable_control),
                "method": "paired_t_test" if contrast.get("pairing") == "paired" else "welch_t_test",
                "transform": transform,
            }
        )
        p_values.append(stats["p_value"])

    q_values = benjamini_hochberg(p_values)
    for row, q_value in zip(rows, q_values):
        row["q_value"] = q_value
        if q_value is None:
            row["significant"] = False
            row["direction"] = "unchanged"
            continue
        if q_value <= DEFAULT_FDR and abs(row["log2_fold_change"]) >= DEFAULT_LOG2FC:
            row["significant"] = True
            row["direction"] = "up" if row["log2_fold_change"] > 0 else "down"
        else:
            row["direction"] = "unchanged"

    return {
        "status": "analyzed",
        "results": rows,
        "warnings": warnings,
        "n_tested": len(rows),
        "n_significant": sum(1 for row in rows if row["significant"]),
    }


# ---------------------------------------------------------------------------
# Gene-to-protein mapping
# ---------------------------------------------------------------------------

def gene_key_for(
    tax_id: int,
    entrez_id: Optional[str],
    symbol: Optional[str] = None,
    ensembl_id: Optional[str] = None,
) -> Optional[str]:
    """Return a stable gene key.

    A symbol alone is never a key. Ensembl is used only when Entrez is absent.
    """
    if entrez_id:
        return f"NCBI:{tax_id}:{entrez_id}"
    if ensembl_id:
        return f"ENSEMBL:{tax_id}:{ensembl_id}"
    return None


def build_local_gene_mapping(host_proteins: Sequence[Mapping[str, Any]], tax_id: int = HOST_TAX_ID) -> dict[str, Any]:
    """Bootstrap exact symbol mappings from curated host proteins.

    These mappings are deliberately labelled medium confidence: they require an
    exact symbol and a unique curated protein, but do not yet prove the Entrez
    cross-reference through UniProt.
    """
    by_symbol: dict[str, list[Mapping[str, Any]]] = defaultdict(list)
    for protein in host_proteins:
        symbol = clean(protein.get("gene_name"))
        if symbol:
            by_symbol[symbol.upper()].append(protein)

    records: list[dict[str, Any]] = []
    for symbol, proteins in sorted(by_symbol.items()):
        unique_ids = {protein.get("entity_id") for protein in proteins if protein.get("entity_id")}
        uniprot_ids = {protein.get("uniprot_id") for protein in proteins if protein.get("uniprot_id")}
        if len(unique_ids) == 1 and len(uniprot_ids) == 1:
            protein = proteins[0]
            records.append(
                {
                    "gene_key": f"SYMBOL:{tax_id}:{symbol}",
                    "tax_id": tax_id,
                    "entrez_id": None,
                    "ensembl_id": None,
                    "gene_symbol": protein.get("gene_name"),
                    "uniprot_id": protein.get("uniprot_id"),
                    "protein_entity_id": protein.get("entity_id"),
                    "status": "resolved",
                    "method": "curated_gene_symbol",
                    "confidence": "medium",
                    "candidates": [],
                }
            )
        else:
            records.append(
                {
                    "gene_key": None,
                    "tax_id": tax_id,
                    "entrez_id": None,
                    "ensembl_id": None,
                    "gene_symbol": symbol,
                    "uniprot_id": None,
                    "protein_entity_id": None,
                    "status": "ambiguous",
                    "method": "curated_gene_symbol",
                    "confidence": "low",
                    "candidates": [
                        {
                            "protein_entity_id": protein.get("entity_id"),
                            "uniprot_id": protein.get("uniprot_id"),
                        }
                        for protein in proteins
                    ],
                }
            )
    return {"records": records}


def load_gene_mapping(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, Mapping):
        records = payload.get("records", [])
    else:
        records = payload
    return [record for record in records if isinstance(record, Mapping)]


def index_gene_mapping(records: Sequence[Mapping[str, Any]]) -> dict[tuple[str, int, str], list[Mapping[str, Any]]]:
    index: dict[tuple[str, int, str], list[Mapping[str, Any]]] = defaultdict(list)
    for record in records:
        try:
            tax_id = int(record.get("tax_id"))
        except (TypeError, ValueError):
            continue
        entrez = clean(record.get("entrez_id"))
        symbol = clean(record.get("gene_symbol"))
        ensembl = clean(record.get("ensembl_id"))
        if entrez:
            index[("entrez", tax_id, str(entrez))].append(record)
        if ensembl:
            index[("ensembl", tax_id, str(ensembl))].append(record)
        if symbol:
            index[("symbol", tax_id, symbol.upper())].append(record)
    return index


def resolve_feature_mapping(
    feature: Mapping[str, Any],
    tax_id: int,
    mapping_index: Mapping[tuple[str, int, str], Sequence[Mapping[str, Any]]],
) -> dict[str, Any]:
    """Resolve one feature using exact Entrez, Ensembl, then exact symbol."""
    if tax_id != HOST_TAX_ID:
        return {
            "protein_entity_id": None,
            "mapping_status": "taxon_mismatch",
            "mapping_method": None,
            "mapping_confidence": None,
            "candidates": [],
        }
    lookup_attempts: list[tuple[str, str]] = []
    entrez = clean(feature.get("entrez_id"))
    symbol = clean(feature.get("gene_symbol"))
    ensembl = clean(feature.get("ensembl_id"))
    if entrez:
        lookup_attempts.append(("entrez", str(entrez)))
    if ensembl:
        lookup_attempts.append(("ensembl", str(ensembl)))
    if symbol:
        lookup_attempts.append(("symbol", symbol.upper()))

    for kind, value in lookup_attempts:
        records = list(mapping_index.get((kind, tax_id, value), []))
        resolved = [
            record
            for record in records
            if record.get("status") == "resolved" and record.get("protein_entity_id")
        ]
        if len({record.get("protein_entity_id") for record in resolved}) == 1:
            record = resolved[0]
            return {
                "protein_entity_id": record.get("protein_entity_id"),
                "mapping_status": "resolved",
                "mapping_method": record.get("method"),
                "mapping_confidence": record.get("confidence"),
                "candidates": [],
            }
        if len(records) > 1 or any(record.get("status") == "ambiguous" for record in records):
            # Ambiguous mapping records short-circuit later lookup attempts.
            return {
                "protein_entity_id": None,
                "mapping_status": "ambiguous",
                "mapping_method": records[0].get("method") if records else None,
                "mapping_confidence": "low",
                "candidates": [
                    {
                        "protein_entity_id": record.get("protein_entity_id"),
                        "uniprot_id": record.get("uniprot_id"),
                    }
                    for record in records
                ],
            }
    return {
        "protein_entity_id": None,
        "mapping_status": "unmapped",
        "mapping_method": None,
        "mapping_confidence": None,
        "candidates": [],
    }


# ---------------------------------------------------------------------------
# Catalog validation
# ---------------------------------------------------------------------------

def validate_catalog(catalog: Mapping[str, Any], host_protein_ids: Iterable[str]) -> list[str]:
    """Validate cross-table references and numeric ranges for the omics catalog."""
    issues: list[str] = []
    studies = catalog.get("omics_studies", []) or []
    samples = catalog.get("omics_samples", []) or []
    contrasts = catalog.get("omics_contrasts", []) or []
    results = catalog.get("omics_results", []) or []
    proteins = set(host_protein_ids)

    study_ids = {study.get("entity_id") for study in studies if study.get("entity_id")}
    sample_ids = {sample.get("entity_id") for sample in samples if sample.get("entity_id")}
    contrast_ids = {contrast.get("entity_id") for contrast in contrasts if contrast.get("entity_id")}

    if len(study_ids) != len(studies):
        issues.append("Study entity_id values are missing or duplicated.")
    if len(sample_ids) != len(samples):
        issues.append("Sample entity_id values are missing or duplicated.")
    if len(contrast_ids) != len(contrasts):
        issues.append("Contrast entity_id values are missing or duplicated.")

    for sample in samples:
        if sample.get("omics_id") not in study_ids:
            issues.append(f"Sample {sample.get('entity_id')} references an unknown study.")
        if sample.get("included") is False and not sample.get("exclusion_reason"):
            issues.append(f"Excluded sample {sample.get('entity_id')} has no exclusion reason.")

    for contrast in contrasts:
        if contrast.get("omics_id") not in study_ids:
            issues.append(f"Contrast {contrast.get('entity_id')} references an unknown study.")
        case_ids = set(contrast.get("case_sample_ids", []) or [])
        control_ids = set(contrast.get("control_sample_ids", []) or [])
        if case_ids & control_ids:
            issues.append(f"Contrast {contrast.get('entity_id')} reuses case and control samples.")
        for sample_id in case_ids | control_ids:
            if sample_id not in sample_ids:
                issues.append(f"Contrast {contrast.get('entity_id')} references unknown sample {sample_id}.")
        if contrast.get("status") == "analyzed":
            if len(case_ids) < MIN_TEST_REPLICATES or len(control_ids) < MIN_TEST_REPLICATES:
                issues.append(f"Analyzed contrast {contrast.get('entity_id')} has too few samples.")
            if not contrast.get("method"):
                issues.append(f"Analyzed contrast {contrast.get('entity_id')} has no method.")

    seen_results = set()
    for result in results:
        key = result.get("result_key")
        if key in seen_results:
            issues.append(f"Duplicate result_key {key}.")
        seen_results.add(key)
        if result.get("contrast_id") not in contrast_ids:
            issues.append(f"Result {key} references an unknown contrast.")
        if result.get("protein_entity_id") and result["protein_entity_id"] not in proteins:
            issues.append(f"Result {key} references unknown host protein {result['protein_entity_id']}.")
        for field in ("p_value", "q_value"):
            value = result.get(field)
            if value is not None and (not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 <= value <= 1):
                issues.append(f"Result {key} has invalid {field}.")
    return issues
