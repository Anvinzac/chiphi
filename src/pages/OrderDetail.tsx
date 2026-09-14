import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PostgrestSingleResponse } from "@supabase/supabase-js";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ClipboardPaste, Copy, Delete, QrCode, Send, Store, X } from "lucide-react";
import DatSiStall, { type StallIngredient } from "@/components/orders/DatSiStall";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  generateShareToken,
  hashPin,
  markOrderPinUnlocked,
  orderShareUrl,
} from "@/lib/orderShare";
import { importOrderCatalogFromSeed } from "@/lib/importOrderCatalog";
import {
  frequentIngredientDotClass,
  topFrequentNamesForCategory,
} from "@/lib/frequentOrderIngredients";
import {
  formatLastOrderQty,
  getLastOrderQty,
  setLastOrderQty,
  type LastOrderQty,
} from "@/lib/orderIngredientLastQty";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  draftHasAmount,
  draftMoneyVnd,
  moneyAmountToDraft,
  type OrderMode,
} from "@/lib/formatOrderQty";
import { customerNameFromUser, formatOrderDay, orderIdentityLine } from "@/lib/orderIdentity";
import { isKitchenAccount, resolveCatalogOwnerId } from "@/lib/kitchenAccount";
import { foldCategoryName } from "@/lib/categoryVisuals";
import { parseOrderText } from "@/lib/parseOrderText";

const STALL_PAD_W = 280;
const STALL_PAD_H = 350;
const STALL_PAD_GAP = 10;
const STALL_PAD_KEY =
  "keypad-key rounded-xl border border-border/60 bg-card py-2 text-base font-medium shadow-sm active:scale-95";
const STALL_PAD_MUTED =
  "keypad-key rounded-xl border border-border/60 bg-muted/40 py-2 text-xs font-medium text-muted-foreground active:scale-95";

type StallPadAnchor = {
  rect: DOMRect;
  col: number;
  columns: number;
};

type StallPadPos = {
  top: number;
  left: number;
  arrow: "top" | "bottom" | "left" | "right";
  arrowOffset: number;
};

type OrderItemDraft = {
  id?: string;
  name: string;
  quantity: string;
  unit: string;
  sort_order: number;
  catalog_id?: string;
  reference_price?: number | null;
  order_mode?: OrderMode;
  money_amount?: string;
  notice?: string;
};

type CatalogIngredient = {
  id: string;
  name: string;
  unit: string;
  category_id: string;
  subcategory: string | null;
  reference_price: number | null;
  quick_quantities: number[];
  order_count?: number;
  emoji?: string | null;
};

type CatalogCategory = {
  id: string;
  name: string;
  sort_order: number;
  source_key?: string | null;
};

function draftLine(draft: OrderItemDraft): string {
  return draft.order_mode === "money"
    ? `${draft.money_amount}k ${draft.name}`.trim()
    : `${draft.quantity}${draft.unit} ${draft.name}`.trim();
}


export default function OrderDetail() {
  const { id: routeId } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const preferredCatKey = searchParams.get("cat") || "";
  const { user } = useAuth();
  const navigate = useNavigate();
  const kitchen = isKitchenAccount(user?.email);
  const isNewSession = routeId === "new";
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState("draft");
  const [shareToken, setShareToken] = useState("");
  const [pin, setPin] = useState("1234");
  const [items, setItems] = useState<OrderItemDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareStep, setShareStep] = useState<"pin" | "qr">("pin");
  const [catalog, setCatalog] = useState<CatalogIngredient[]>([]);
  const [catalogCats, setCatalogCats] = useState<CatalogCategory[]>([]);
  const [lockedCatId, setLockedCatId] = useState<string>("");
  const [ingSearch, setIngSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteApplying, setPasteApplying] = useState(false);
  const pasteFieldRef = useRef<HTMLTextAreaElement>(null);
  const [numpadIng, setNumpadIng] = useState<CatalogIngredient | null>(null);
  const [numpadValue, setNumpadValue] = useState("");
  const [numpadMode, setNumpadMode] = useState<OrderMode>("measure");
  const [numpadUnit, setNumpadUnit] = useState("kg");
  const [numpadAnchor, setNumpadAnchor] = useState<StallPadAnchor | null>(null);
  const [numpadPos, setNumpadPos] = useState<StallPadPos | null>(null);
  const [numpadLast, setNumpadLast] = useState<LastOrderQty | null>(null);
  const [numpadUnitOpen, setNumpadUnitOpen] = useState(false);
  const numpadTypingRef = useRef(false);
  /** Real DB id once the first ingredient was saved; null while UI-only draft. */
  const [orderId, setOrderId] = useState<string | null>(isNewSession ? null : routeId || null);
  const orderIdRef = useRef<string | null>(orderId);
  const persistingRef = useRef(false);
  const justCreatedIdRef = useRef<string | null>(null);
  const draftTitleReadyRef = useRef(false);
  const [identity, setIdentity] = useState<{
    customer_name?: string | null;
    created_at?: string | null;
    day_seq?: number | null;
    mgmt_id?: string | null;
  }>({});

  useEffect(() => {
    orderIdRef.current = orderId;
  }, [orderId]);

  const loadExisting = useCallback(async (existingId: string) => {
    if (!user) return;
    setLoading(true);
    let order: any = null;
    let error: any = null;
    // Try with customer_name etc., fallback if columns missing (migration not yet applied)
    const trySelect = async (cols: string) => {
      const res = await supabase.from("orders").select(cols).eq("id", existingId).eq("user_id", user.id).maybeSingle();
      return res;
    };
    const resAll = await trySelect("*");
    if (resAll.error && String(resAll.error.message).includes("customer_name")) {
      const fallback = await trySelect("id, title, status, share_token, created_at");
      order = fallback.data;
      error = fallback.error;
    } else {
      order = resAll.data;
      error = resAll.error;
    }
    if (error || !order) {
      toast.error(error?.message || "Không tìm thấy đơn");
      navigate("/orders");
      return;
    }
    setTitle(order.title);
    setStatus(order.status);
    setShareToken(order.share_token);
    setOrderId(order.id);
    setIdentity({
      customer_name: order.customer_name ?? null,
      created_at: order.created_at,
      day_seq: order.day_seq ?? null,
      mgmt_id: order.mgmt_id ?? null,
    });
    const { data: rows } = await supabase
      .from("order_items")
      .select("*")
      .eq("order_id", existingId)
      .order("sort_order", { ascending: true });
    const nextItems: OrderItemDraft[] = (rows || [])
      .filter(r => !r.is_alternate)
      .map((r, i) => {
        const money = r.order_mode === "money";
        return {
          id: r.id,
          name: r.name,
          quantity: String(r.quantity),
          unit: r.unit,
          sort_order: r.sort_order ?? i,
          order_mode: money ? "money" : "measure",
          money_amount: money ? moneyAmountToDraft(Number(r.money_amount) || 0) : "",
          notice: r.notice ?? "",
        };
      });
    setItems(nextItems);
    setPasteText(nextItems.map(draftLine).filter(Boolean).join("\n"));
    setPasteFromStall(true);
    setLoading(false);
  }, [user, navigate]);

  useEffect(() => {
    if (!user || !routeId) return;
    if (routeId === "new") {
      draftTitleReadyRef.current = false;
      setOrderId(null);
      orderIdRef.current = null;
      setItems([]);
      setShareToken("");
      setStatus("draft");
      setTitle("");
      setIdentity({});
      setLoading(false);
      return;
    }
    if (justCreatedIdRef.current === routeId) {
      justCreatedIdRef.current = null;
      setOrderId(routeId);
      orderIdRef.current = routeId;
      setLoading(false);
      return;
    }
    void loadExisting(routeId);
  }, [user, routeId, loadExisting]);

  const loadCatalog = useCallback(async () => {
    if (!user) return;
    const catalogOwnerId = await resolveCatalogOwnerId(user.id, user.email);
    const [cats, ings] = await Promise.all([
      supabase
        .from("order_categories")
        .select("id, name, sort_order, source_key")
        .eq("user_id", catalogOwnerId)
        .order("sort_order", { ascending: true }),
      supabase
        .from("order_ingredients")
        .select(
          "id, name, unit, category_id, subcategory, reference_price, quick_quantities, order_count, emoji",
        )
        .eq("user_id", catalogOwnerId)
        .order("name", { ascending: true }),
    ]);
    let ingsRes: PostgrestSingleResponse<any[]> = ings as PostgrestSingleResponse<any[]>;
    if (ings.error && /emoji/i.test(ings.error.message || "")) {
      ingsRes = (await supabase
        .from("order_ingredients")
        .select(
          "id, name, unit, category_id, subcategory, reference_price, quick_quantities, order_count",
        )
        .eq("user_id", catalogOwnerId)
        .order("name", { ascending: true })) as PostgrestSingleResponse<any[]>;
    }
    const nextCats = (cats.data as CatalogCategory[]) || [];
    setCatalogCats(nextCats);
    if (ingsRes.data) {
      setCatalog(
        (ingsRes.data as any[]).map(r => ({
          ...r,
          emoji: r.emoji ?? null,
          order_count: typeof r.order_count === "number" ? r.order_count : 0,
          quick_quantities: Array.isArray(r.quick_quantities) ? r.quick_quantities : [],
        })),
      );
    } else {
      setCatalog([]);
    }

    const preferred = preferredCatKey
      ? nextCats.find(c => c.source_key === preferredCatKey)
      : null;
    setLockedCatId(preferred?.id || nextCats[0]?.id || "");
  }, [user, preferredCatKey]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const shareUrl = useMemo(
    () => (shareToken ? orderShareUrl(shareToken) : ""),
    [shareToken],
  );

  const lockedCat = catalogCats.find(c => c.id === lockedCatId);
  const lockedCatName = lockedCat?.name || "Danh mục";

  const topFrequentNames = useMemo(
    () => topFrequentNamesForCategory(catalog, lockedCatId),
    [catalog, lockedCatId],
  );

  useEffect(() => {
    if (routeId !== "new" || draftTitleReadyRef.current) return;
    if (!lockedCat?.name) return;
    draftTitleReadyRef.current = true;
    setTitle(`Đơn ${lockedCat.name} · ${format(new Date(), "d/M HH:mm")}`);
  }, [routeId, lockedCat?.name]);

  const addedByName = useMemo(() => {
    const map = new Map<string, number>();
    items.forEach((row, i) => map.set(row.name.trim().toLowerCase(), i));
    return map;
  }, [items]);

  const parsedPaste = useMemo(
    () => parseOrderText(pasteText, catalog),
    [pasteText, catalog],
  );
  const pasteNewCount = parsedPaste.filter(l => !l.matched).length;

  const activeIngredients = useMemo(() => {
    if (!lockedCatId) return [];
    const q = ingSearch.trim().toLowerCase();
    return catalog.filter(ing => {
      if (ing.category_id !== lockedCatId) return false;
      if (q && !ing.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalog, lockedCatId, ingSearch]);

  const liveNumpadLabel = useMemo(() => {
    if (!numpadIng) return null;
    const raw = numpadValue.trim();
    if (!raw) return null;
    return numpadMode === "money"
      ? { value: raw, unit: "k" }
      : { value: raw, unit: numpadUnit };
  }, [numpadIng, numpadValue, numpadMode, numpadUnit]);

  const pickedLabel = useCallback(
    (name: string) => {
      if (numpadIng && name.trim().toLowerCase() === numpadIng.name.trim().toLowerCase()) {
        // Live draft wins while the pad is open (clearing empties the crate too).
        return liveNumpadLabel;
      }
      const idx = addedByName.get(name.trim().toLowerCase());
      if (idx == null) return null;
      const row = items[idx];
      if (!row) return null;
      return row.order_mode === "money"
        ? { value: row.money_amount || "", unit: "k" }
        : { value: row.quantity || "", unit: row.unit };
    },
    [addedByName, items, numpadIng, liveNumpadLabel],
  );

  const closeNumpad = useCallback(() => {
    setNumpadIng(null);
    setNumpadValue("");
    setNumpadAnchor(null);
    setNumpadPos(null);
    setNumpadLast(null);
    setNumpadUnitOpen(false);
    numpadTypingRef.current = false;
  }, []);

  const padDraftRef = useRef({
    ing: null as CatalogIngredient | null,
    value: "",
    mode: "measure" as OrderMode,
    unit: "kg",
  });
  padDraftRef.current = { ing: numpadIng, value: numpadValue, mode: numpadMode, unit: numpadUnit };

  const appendPastedLine = (draft: OrderItemDraft) => {
    const line = draftLine(draft);
    setPasteFromStall(true);
    setPasteText(prev => (prev.trim() ? `${prev.trimEnd()}\n${line}` : line));
  };

  /** Persist a positive qty draft. Empty drafts are ignored (Xóa / Lưu trống still delete). */
  const commitPadDraft = useCallback(
    (
      ing: CatalogIngredient,
      rawIn: string,
      mode: OrderMode,
      unit: string,
    ) => {
      const raw = rawIn.trim();
      if (!raw || Number(raw) <= 0) return false;
      const draft: OrderItemDraft = {
        name: ing.name,
        quantity: mode === "measure" ? raw : "",
        unit: mode === "measure" ? unit : ing.unit || "kg",
        sort_order: 0,
        catalog_id: ing.id,
        reference_price: ing.reference_price,
        order_mode: mode,
        money_amount: mode === "money" ? raw : "",
        notice: "",
      };
      const key = ing.name.trim().toLowerCase();
      setItems(prev => {
        const existsIdx = prev.findIndex(r => r.name.trim().toLowerCase() === key);
        const next =
          existsIdx >= 0
            ? prev.map((r, i) => (i === existsIdx ? { ...r, ...draft, id: r.id, sort_order: i } : r))
            : [...prev, { ...draft, sort_order: prev.length }];
        queueMicrotask(() => syncItemsSideEffects(next));
        return next;
      });
      if (user) {
        setLastOrderQty(user.id, ing.name, {
          value: raw,
          unit: mode === "money" ? "k" : unit,
          mode,
        });
      }
      appendPastedLine(draft);
      return true;
    },
    // syncItemsSideEffects / appendPastedLine close over latest setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user],
  );

  /** Outside tap / jump to next crate — save if typed, never delete on empty. */
  const saveNumpadOnOutside = useCallback(() => {
    const { ing, value, mode, unit } = padDraftRef.current;
    if (ing) commitPadDraft(ing, value, mode, unit);
    closeNumpad();
  }, [commitPadDraft, closeNumpad]);

  const openNumpadFor = useCallback(
    (ing: StallIngredient | CatalogIngredient, el: HTMLButtonElement) => {
      const full = catalog.find(c => c.id === ing.id) || (ing as CatalogIngredient);
      const prev = padDraftRef.current.ing;
      if (prev) {
        const same = prev.name.trim().toLowerCase() === full.name.trim().toLowerCase();
        commitPadDraft(prev, padDraftRef.current.value, padDraftRef.current.mode, padDraftRef.current.unit);
        if (same) {
          closeNumpad();
          return;
        }
      }

      const existing = items.find(r => r.name.trim().toLowerCase() === full.name.trim().toLowerCase());
      const rect = el.getBoundingClientRect();
      const col = Number(el.dataset.stallCol || "0");
      const columns = window.innerWidth >= 420 ? 3 : 2;
      setNumpadAnchor({ rect, col, columns });
      setNumpadLast(user ? getLastOrderQty(user.id, full.name) : null);
      if (existing) {
        setNumpadIng(full);
        setNumpadMode(existing.order_mode || "measure");
        if (existing.order_mode === "money") {
          setNumpadUnit("k");
          setNumpadValue(existing.money_amount ?? "");
        } else {
          setNumpadUnit(existing.unit || full.unit || "kg");
          setNumpadValue(existing.quantity ?? "");
        }
      } else {
        setNumpadIng(full);
        setNumpadMode("measure");
        setNumpadUnit(full.unit || "kg");
        setNumpadValue("");
      }
      numpadTypingRef.current = false;
      setNumpadUnitOpen(false);
    },
    [catalog, items, user, commitPadDraft, closeNumpad],
  );

  useEffect(() => {
    if (!numpadIng || !numpadAnchor) {
      setNumpadPos(null);
      return;
    }
    const compute = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = numpadAnchor.rect;
      const preferBelow = rect.top + rect.height / 2 < vh * 0.42;
      let top: number;
      let left: number;
      let arrow: StallPadPos["arrow"];
      let arrowOffset: number;

      if (preferBelow) {
        left = rect.left + rect.width / 2 - STALL_PAD_W / 2;
        left = Math.max(8, Math.min(left, vw - STALL_PAD_W - 8));
        top = rect.bottom + STALL_PAD_GAP;
        if (top + STALL_PAD_H > vh - 8) {
          top = rect.top - STALL_PAD_H - STALL_PAD_GAP;
          arrow = "bottom";
        } else {
          arrow = "top";
        }
        top = Math.max(8, Math.min(top, vh - STALL_PAD_H - 8));
        arrowOffset = rect.left + rect.width / 2 - left;
        arrowOffset = Math.max(12, Math.min(STALL_PAD_W - 12, arrowOffset));
      } else {
        // Sideways for lower crates so the cell stays visible
        const showRight = numpadAnchor.col < numpadAnchor.columns / 2;
        top = rect.top + rect.height / 2 - STALL_PAD_H / 2;
        top = Math.max(8, Math.min(top, vh - STALL_PAD_H - 8));
        if (showRight) {
          left = rect.right + STALL_PAD_GAP;
          if (left + STALL_PAD_W > vw - 8) left = rect.left - STALL_PAD_W - STALL_PAD_GAP;
          arrow = left >= rect.right ? "left" : "right";
        } else {
          left = rect.left - STALL_PAD_W - STALL_PAD_GAP;
          if (left < 8) left = rect.right + STALL_PAD_GAP;
          arrow = left <= rect.left - STALL_PAD_W ? "right" : "left";
        }
        left = Math.max(8, Math.min(left, vw - STALL_PAD_W - 8));
        arrowOffset = rect.top + rect.height / 2 - top;
        arrowOffset = Math.max(12, Math.min(STALL_PAD_H - 12, arrowOffset));
      }
      setNumpadPos({ top, left, arrow, arrowOffset });
    };
    compute();
    const onResize = () => compute();
    const onScroll = () => saveNumpadOnOutside();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [numpadIng, numpadAnchor, saveNumpadOnOutside]);

  const numpadDigit = (d: string) => {
    const fresh = !numpadTypingRef.current;
    numpadTypingRef.current = true;
    setNumpadValue(prev => {
      if (fresh) return d;
      if (prev.length >= 6) return prev;
      if (prev === "0") return d;
      return prev + d;
    });
  };

  const numpadBackspace = () => {
    setNumpadValue(prev => {
      const next = prev.slice(0, -1);
      if (next === "") numpadTypingRef.current = false;
      return next;
    });
  };

  const numpadClear = () => {
    setNumpadValue("");
    numpadTypingRef.current = false;
  };

  const numpadUnitChoices = useMemo(() => {
    if (!numpadIng) return [] as string[];
    const base = numpadIng.unit || "kg";
    const common = ["kg", "g", "bó", "bịch", "hộp", "chai", "gói", "cái", "lạng", "trái", "quả", "củ", "thùng", "túi"];
    const ordered = [base, ...common.filter(u => u !== base), "k"];
    return Array.from(new Set(ordered));
  }, [numpadIng]);

  const pickNumpadUnit = (unit: string) => {
    setNumpadUnit(unit);
    setNumpadMode(unit === "k" ? "money" : "measure");
    setNumpadUnitOpen(false);
  };

  const applyLastQty = () => {
    if (!numpadLast) return;
    setNumpadValue(numpadLast.value);
    setNumpadUnit(numpadLast.mode === "money" ? "k" : numpadLast.unit);
    setNumpadMode(numpadLast.mode);
    numpadTypingRef.current = false;
  };

  const confirmNumpad = () => {
    if (!numpadIng) return;
    const raw = numpadValue.trim();
    if (!raw || Number(raw) <= 0) {
      const idx = items.findIndex(r => r.name.trim().toLowerCase() === numpadIng.name.trim().toLowerCase());
      if (idx >= 0) {
        setItems(prev => {
          const next = prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, sort_order: i }));
          queueMicrotask(() => syncItemsSideEffects(next));
          return next;
        });
      }
      closeNumpad();
      return;
    }
    commitPadDraft(numpadIng, raw, numpadMode, numpadUnit);
    closeNumpad();
  };

  useEffect(() => {
    if (!numpadIng) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (numpadUnitOpen) {
          setNumpadUnitOpen(false);
          return;
        }
        closeNumpad();
      }
      if (e.key === "Enter") confirmNumpad();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [numpadIng, closeNumpad, numpadValue, numpadMode, numpadUnit, numpadUnitOpen]);

  const deleteNumpadItem = () => {
    if (!numpadIng) return;
    const idx = items.findIndex(r => r.name.trim().toLowerCase() === numpadIng.name.trim().toLowerCase());
    if (idx >= 0) {
      setItems(prev => {
        const next = prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, sort_order: i }));
        queueMicrotask(() => syncItemsSideEffects(next));
        return next;
      });
    }
    closeNumpad();
  };

  const persistDraftRows = async (oid: string, rows: OrderItemDraft[]) => {
    const cleaned = rows
      .map((row, i) => {
        const money = row.order_mode === "money";
        return {
          name: row.name.trim(),
          order_mode: money ? "money" : "measure",
          money_amount: money ? draftMoneyVnd(row) : null,
          quantity: money ? 1 : Number(row.quantity) || 0,
          unit: row.unit || "kg",
          notice: row.notice?.trim() || null,
          sort_order: i,
        };
      })
      .filter(row =>
        row.name && (row.order_mode === "money" ? (row.money_amount ?? 0) > 0 : row.quantity > 0),
      );
    await supabase.from("order_items").delete().eq("order_id", oid).eq("is_alternate", false);
    if (cleaned.length === 0) return;
    const { error } = await supabase.from("order_items").insert(
      cleaned.map(row => ({
        order_id: oid,
        name: row.name,
        quantity: row.quantity,
        unit: row.unit,
        sort_order: row.sort_order,
        status: "pending",
        order_mode: row.order_mode,
        money_amount: row.money_amount,
        notice: row.notice,
      })),
    );
    if (error) throw error;
  };

  /** Create the order in DB on first real line; no-op if already persisted. */
  const ensurePersisted = useCallback(
    async (rows: OrderItemDraft[]) => {
      if (!user) return null;
      if (orderIdRef.current) return orderIdRef.current;
      const cleaned = rows.filter(draftHasAmount);
      if (cleaned.length === 0) return null;
      if (persistingRef.current) return orderIdRef.current;
      persistingRef.current = true;
      try {
        const token = generateShareToken();
        let data: any = null;
        let error: any = null;
        // Try with customer_name etc., fallback if columns missing (migration not applied)
        const tryInsert = async (withCustomer: boolean) => {
          const payload: Record<string, unknown> = {
            user_id: user.id,
            title: title.trim() || `Đơn ${lockedCatName} · ${format(new Date(), "d/M HH:mm")}`,
            status: "draft",
            share_token: token,
            supplier_pin_hash: await hashPin(pin || "1234"),
          };
          if (withCustomer) payload.customer_name = customerNameFromUser(user);
          const cols = withCustomer
            ? "id, share_token, customer_name, created_at, day_seq, mgmt_id"
            : "id, share_token, created_at";
          return await supabase.from("orders").insert(payload as any).select(cols).single();
        };
        const res1 = await tryInsert(true);
        if (res1.error && String(res1.error.message).includes("customer_name")) {
          const res2 = await tryInsert(false);
          data = res2.data;
          error = res2.error;
        } else {
          data = res1.data;
          error = res1.error;
        }
        if (error) throw error;
        await persistDraftRows(data.id, rows);
        orderIdRef.current = data.id;
        setOrderId(data.id);
        setShareToken(data.share_token || token);
        setIdentity({
          customer_name: data.customer_name ?? customerNameFromUser(user),
          created_at: data.created_at,
          day_seq: data.day_seq ?? null,
          mgmt_id: data.mgmt_id ?? null,
        });
        justCreatedIdRef.current = data.id;
        const catQ = preferredCatKey ? `?cat=${encodeURIComponent(preferredCatKey)}` : "";
        navigate(`/orders/${data.id}${catQ}`, { replace: true });
        void loadCatalog();
        return data.id;
      } catch (err: any) {
        toast.error(err.message || "Không lưu được đơn");
        return null;
      } finally {
        persistingRef.current = false;
      }
    },
    [user, title, lockedCatName, pin, preferredCatKey, navigate, loadCatalog],
  );

  /** If every line is gone, drop the DB row and return to a UI-only draft. */
  const abandonEmptyOrder = useCallback(async () => {
    const oid = orderIdRef.current;
    if (!user || !oid) return;
    try {
      await supabase.from("order_items").delete().eq("order_id", oid);
      await supabase.from("orders").delete().eq("id", oid).eq("user_id", user.id);
    } catch {
      /* best-effort */
    }
    orderIdRef.current = null;
    setOrderId(null);
    setShareToken("");
    setStatus("draft");
    const catQ = preferredCatKey ? `?cat=${encodeURIComponent(preferredCatKey)}` : "";
    navigate(`/orders/new${catQ}`, { replace: true });
  }, [user, preferredCatKey, navigate]);

  const syncItemsSideEffects = useCallback(
    (next: OrderItemDraft[]) => {
      const hasLines = next.some(r => r.name.trim());
      if (hasLines) {
        const alreadyPersisted = !!orderIdRef.current;
        void ensurePersisted(next).then(oid => {
          if (oid && alreadyPersisted) {
            void persistDraftRows(oid, next)
              .then(() => loadCatalog())
              .catch(() => {
                /* silent — explicit Lưu still available */
              });
          }
        });
      } else if (orderIdRef.current) {
        void abandonEmptyOrder();
      }
    },
    [ensurePersisted, abandonEmptyOrder, loadCatalog],
  );

  const applyPastedLines = async () => {
    if (!user || parsedPaste.length === 0) return;
    if (!lockedCatId) {
      toast.error("Chưa có danh mục để thêm nguyên liệu mới");
      return;
    }
    setPasteApplying(true);
    try {
      type PasteIng = {
        id: string;
        name: string;
        unit: string;
        reference_price: number | null;
      };
      const byFold = new Map<string, PasteIng>();
      for (const ing of catalog) {
        const key = foldCategoryName(ing.name);
        if (!byFold.has(key)) {
          byFold.set(key, {
            id: ing.id,
            name: ing.name,
            unit: ing.unit,
            reference_price: ing.reference_price,
          });
        }
      }

      let createdCount = 0;
      const pending: { fold: string; name: string; unit: string }[] = [];
      const seenNew = new Set<string>();
      for (const line of parsedPaste) {
        if (line.matched) {
          byFold.set(foldCategoryName(line.name), line.matched);
          continue;
        }
        const fold = foldCategoryName(line.name);
        if (byFold.has(fold) || seenNew.has(fold)) continue;
        seenNew.add(fold);
        pending.push({
          fold,
          name: line.name,
          unit: line.mode === "measure" && line.unit ? line.unit : "kg",
        });
      }
      if (pending.length) {
        const { data, error } = await supabase
          .from("order_ingredients")
          .insert(
            pending.map(p => ({
              user_id: user.id,
              category_id: lockedCatId,
              name: p.name,
              unit: p.unit,
            })),
          )
          .select("id, name, unit, reference_price");
        if (error) throw error;
        createdCount = data?.length ?? 0;
        for (const row of data || []) {
          byFold.set(foldCategoryName(row.name), row as PasteIng);
        }
      }

      const next = [...items];
      const indexByFold = new Map<string, number>();
      next.forEach((row, i) => {
        const key = foldCategoryName(row.name);
        if (key && !indexByFold.has(key)) indexByFold.set(key, i);
      });

      for (const line of parsedPaste) {
        const fold = foldCategoryName(line.name);
        const ing = byFold.get(fold);
        const existingIdx = indexByFold.get(fold);
        const draft: OrderItemDraft = {
          name: ing?.name ?? line.name,
          quantity: line.mode === "measure" ? line.quantity : "",
          unit: line.mode === "measure" ? (line.unit || ing?.unit || "kg") : (ing?.unit || "kg"),
          sort_order: existingIdx != null ? next[existingIdx].sort_order : next.length,
          catalog_id: ing?.id,
          reference_price: ing?.reference_price ?? null,
          order_mode: line.mode,
          money_amount: line.mode === "money" ? line.moneyThousands : "",
        };
        if (existingIdx != null) {
          next[existingIdx] = { ...next[existingIdx], ...draft };
        } else {
          indexByFold.set(fold, next.length);
          next.push(draft);
        }
      }

      setItems(next);
      setPasteFromStall(true);
      syncItemsSideEffects(next);
      if (createdCount) await loadCatalog();
      toast.success(`Đã thêm ${parsedPaste.length} dòng`, {
        description: createdCount
          ? `${createdCount} nguyên liệu mới vào danh mục`
          : undefined,
      });
    } catch (e) {
      toast.error("Không dán được đơn", {
        description: e instanceof Error ? e.message : "Thử lại sau.",
      });
    } finally {
      setPasteApplying(false);
    }
  };

  const pastedLines = useMemo(
    () => pasteText.split("\n").filter(l => l.trim()),
    [pasteText],
  );
  const hasPastedLines = pastedLines.length > 0;
  const [editingPasted, setEditingPasted] = useState(false);
  const [pasteFromStall, setPasteFromStall] = useState(false);
  const pastableRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editingPasted) return;
    const el = pastableRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight - el.clientHeight;
      el.scrollLeft = el.scrollWidth - el.clientWidth;
    });
  }, [pasteText, editingPasted]);

  useEffect(() => {
    if (editingPasted) pasteFieldRef.current?.focus();
  }, [editingPasted]);

  const handleCopyPasted = async () => {
    const text = pasteText.trim();
    if (!text) {
      toast.error("Chưa có gì để copy");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Đã copy đơn");
    } catch {
      toast.error("Không copy được");
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        toast.error("Clipboard trống");
        return;
      }
      setPasteFromStall(false);
      setPasteText(prev => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text));
    } catch (err: unknown) {
      // Chrome blocks clipboard reads on the insecure contexts used for LAN
      // testing, so fall back to focusing the field for a manual paste.
      const message = err instanceof Error ? err.message : "Không đọc được clipboard";
      toast.error(message, { description: "Nhấn giữ ô dưới và chọn Paste." });
      pasteFieldRef.current?.focus();
    }
  };

  const numpadTitle = numpadIng?.name || "";

  const runImport = async () => {
    if (!user || importing) return;
    setImporting(true);
    try {
      const result = await importOrderCatalogFromSeed(user.id);
      toast.success(`Đã nhập ${result.ingredients} nguyên liệu`);
      await loadCatalog();
    } catch (err: any) {
      toast.error(err.message || "Nhập thất bại — chạy migration chưa?");
    } finally {
      setImporting(false);
    }
  };

  const save = async (nextStatus?: string, pinOverride?: string) => {
    if (!user) return false;
    const cleaned = items.filter(draftHasAmount);

    if (cleaned.length === 0) {
      toast.error("Chọn ít nhất một nguyên liệu");
      return false;
    }

    setSaving(true);
    try {
      let oid = orderIdRef.current;
      if (!oid) {
        oid = await ensurePersisted(items);
        if (!oid) return false;
      }

      const pinHash = await hashPin((pinOverride ?? pin) || "1234");
      const { error: orderErr } = await supabase
        .from("orders")
        .update({
          title: title.trim() || "Đơn hàng",
          status: nextStatus || status,
          supplier_pin_hash: pinHash,
          updated_at: new Date().toISOString(),
        })
        .eq("id", oid)
        .eq("user_id", user.id);
      if (orderErr) throw orderErr;

      await persistDraftRows(oid, items);

      if (nextStatus) setStatus(nextStatus);
      toast.success("Đã lưu");
      return true;
    } catch (err: any) {
      toast.error(err.message || "Lưu thất bại");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const submitForApproval = async () => {
    const cleaned = items.filter(draftHasAmount);
    if (cleaned.length === 0) {
      toast.error("Chọn ít nhất một nguyên liệu");
      return;
    }

    setSaving(true);
    try {
      let oid = orderIdRef.current;
      const ok = await save();
      if (!ok) return;
      oid = orderIdRef.current;
      if (!oid) return;

      const { data, error } = await supabase.rpc("submit_order_for_approval", { p_order_id: oid });
      if (error) {
        toast.error(error.message);
        return;
      }
      if (!data) {
        toast.error("Tài khoản bếp chưa được gán cho admin");
        return;
      }
      setStatus("pending");
      toast.success("Đã gửi duyệt");
      navigate("/orders");
    } catch (err: any) {
      toast.error(err.message || "Gửi duyệt thất bại");
    } finally {
      setSaving(false);
    }
  };

  const openShareFlow = () => {
    if (items.filter(draftHasAmount).length === 0) {
      toast.error("Chọn ít nhất một nguyên liệu");
      return;
    }
    setShareStep("pin");
    setShareOpen(true);
  };

  const confirmPinAndShare = async () => {
    const trimmed = (pin || "").trim();
    if (trimmed.length < 4) {
      toast.error("PIN cần ít nhất 4 số");
      return;
    }
    const ok = await save("shared", trimmed);
    if (!ok) return;
    const oid = orderIdRef.current;
    if (!shareToken && oid) {
      const token = generateShareToken();
      await supabase.from("orders").update({ share_token: token }).eq("id", oid);
      setShareToken(token);
    }
    setShareStep("qr");
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Đã copy link");
    } catch {
      toast.error("Không copy được");
    }
  };

  const openVendorPreview = async () => {
    const oid = orderIdRef.current;
    if (!oid) {
      toast.error("Lưu đơn trước đã");
      return;
    }
    if (status !== "shared" && status !== "closed") {
      const ok = await save("shared");
      if (!ok) return;
    }
    let token = shareToken;
    if (!token) {
      token = generateShareToken();
      const { error } = await supabase.from("orders").update({ share_token: token }).eq("id", oid);
      if (error) {
        toast.error(error.message);
        return;
      }
      setShareToken(token);
    }
    markOrderPinUnlocked(token);
    setShareOpen(false);
    navigate(`/o/${token}?from=${oid}`);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        Đang tải…
      </div>
    );
  }

  return (
    <div className="dat-si-page">
      <header className="dat-si-page__head">
        <div className="flex items-center gap-3">
          <Link
            to="/orders"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Quay lại"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-lg text-foreground">
              {identity.customer_name?.trim() || customerNameFromUser(user)}
            </h1>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {orderIdentityLine(identity) ||
                [formatOrderDay(new Date().toISOString()), lockedCatName && `Đặt sỉ · ${lockedCatName}`]
                  .filter(Boolean)
                  .join(" · ")}
            </p>
          </div>
          {orderId && (
            <button
              type="button"
              onClick={() => void openVendorPreview()}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Xem như nhà cung cấp"
            >
              <Store className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {catalogCats.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-xs text-muted-foreground">
            Chưa có danh mục / nguyên liệu. Nhập từ pantry để bắt đầu.
          </p>
          <Button type="button" size="sm" disabled={importing} onClick={runImport}>
            {importing ? "Đang nhập…" : "Nhập từ pantry"}
          </Button>
        </div>
      ) : (
        <>
          <section className="dat-si-phieu" aria-label="Phiếu đặt sỉ">
            <div className="dat-si-phieu__bar">
              <div className="min-w-0">
                <p className="dat-si-phieu__title">Phiếu {lockedCatName}</p>
                <p className="dat-si-phieu__hint">
                  {hasPastedLines
                    ? `${pastedLines.length} dòng · chạm để sửa`
                    : "10k = 10.000₫ · 10kg = khối lượng"}
                </p>
              </div>
              {hasPastedLines ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 text-xs"
                  onClick={() => void handleCopyPasted()}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 shrink-0 gap-1.5 text-xs"
                  onClick={() => void pasteFromClipboard()}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Paste
                </Button>
              )}
            </div>
            {hasPastedLines && !editingPasted ? (
              <div
                ref={pastableRef}
                onClick={() => setEditingPasted(true)}
                className="dat-si-phieu__sheet"
                aria-live="polite"
                role="button"
                tabIndex={0}
                aria-label="Chạm để chỉnh sửa phiếu"
                onKeyDown={e => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setEditingPasted(true);
                  }
                }}
              >
                {pastedLines.map((line, idx) => (
                  <div key={idx} className="dat-si-phieu__line">
                    {line}
                  </div>
                ))}
              </div>
            ) : null}
            {!hasPastedLines && !editingPasted ? (
              <button
                type="button"
                className="dat-si-phieu__wake"
                onClick={() => setEditingPasted(true)}
              >
                Chạm để viết phiếu…
              </button>
            ) : null}
            {editingPasted && (
              <Textarea
                ref={pasteFieldRef}
                value={pasteText}
                onChange={e => {
                  setPasteFromStall(false);
                  setPasteText(e.target.value);
                }}
                onBlur={() => setEditingPasted(false)}
                placeholder={"Dán tin nhắn…\n10kg cà rốt\n10k lá quế"}
                className="dat-si-phieu__field focus-visible:ring-0 focus-visible:ring-offset-0"
                autoFocus
              />
            )}
            {parsedPaste.length > 0 && !pasteFromStall && (
              <Button
                type="button"
                size="sm"
                className="dat-si-phieu__apply"
                disabled={pasteApplying}
                onClick={() => void applyPastedLines()}
              >
                {pasteApplying
                  ? "Đang thêm…"
                  : pasteNewCount
                    ? `Thêm ${parsedPaste.length} dòng · ${pasteNewCount} mới`
                    : `Thêm ${parsedPaste.length} dòng`}
              </Button>
            )}
          </section>

          <DatSiStall
            ingredients={activeIngredients}
            searching={Boolean(ingSearch.trim())}
            search={ingSearch}
            onSearch={setIngSearch}
            pickedLabel={pickedLabel}
            activeName={numpadIng?.name ?? null}
            frequentDot={name => frequentIngredientDotClass(name, topFrequentNames)}
            onPick={openNumpadFor}
          />
        </>
      )}

      <div className="dat-si-page__foot">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            disabled={saving}
            onClick={() => save()}
          >
            Lưu nháp
          </Button>
          {kitchen ? (
            <Button
              type="button"
              className="flex-1 gap-1.5"
              disabled={saving || status === "pending"}
              onClick={() => void submitForApproval()}
            >
              <Send className="h-4 w-4" />
              {status === "pending" ? "Đang chờ duyệt" : "Gửi duyệt"}
            </Button>
          ) : (
            <Button
              type="button"
              className="flex-1 gap-1.5"
              disabled={saving}
              onClick={openShareFlow}
            >
              <QrCode className="h-4 w-4" />
              Link & QR
            </Button>
          )}
        </div>
      </div>

      {numpadIng && numpadPos ? (
        <>
          <button
            type="button"
            aria-label="Lưu và đóng"
            onClick={saveNumpadOnOutside}
            className="fixed inset-0 z-40 bg-black/10"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Số lượng ${numpadTitle}`}
            className="dat-si-pad fixed z-50 flex w-[280px] flex-col rounded-2xl border bg-card shadow-[0_8px_30px_-8px_rgba(0,0,0,0.22)]"
            style={{ top: numpadPos.top, left: numpadPos.left }}
          >
            <div
              aria-hidden
              className="absolute h-3 w-3 rotate-45 bg-card"
              style={
                numpadPos.arrow === "top"
                  ? { top: -6, left: numpadPos.arrowOffset - 6 }
                  : numpadPos.arrow === "bottom"
                    ? { bottom: -6, left: numpadPos.arrowOffset - 6 }
                    : numpadPos.arrow === "left"
                      ? { left: -6, top: numpadPos.arrowOffset - 6 }
                      : { right: -6, top: numpadPos.arrowOffset - 6 }
              }
            />
            <div className="flex items-center justify-between px-3 pb-1 pt-3">
              <span className="min-w-0 truncate font-display text-sm font-semibold">{numpadTitle}</span>
              <button
                type="button"
                onClick={closeNumpad}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Đóng"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              className={`mx-3 grid items-center gap-1.5 ${
                numpadLast ? "grid-cols-[minmax(0,7fr)_minmax(0,3fr)]" : "grid-cols-1"
              }`}
            >
              <div
                className={`relative flex h-[2.1rem] min-w-0 items-stretch gap-1 rounded-xl border bg-muted/30 px-1.5 py-0.5 text-lg font-semibold tabular-nums${
                  numpadValue ? " pad-value-preview" : ""
                }`}
              >
                <span className="flex min-w-0 shrink items-center truncate px-1">
                  {numpadValue !== "" ? (
                    numpadValue
                  ) : (
                    <span className="text-xs font-medium text-muted-foreground/40">—</span>
                  )}
                </span>
                <div className="relative flex shrink-0 items-stretch">
                  <button
                    type="button"
                    onClick={() => setNumpadUnitOpen(open => !open)}
                    aria-expanded={numpadUnitOpen}
                    aria-haspopup="listbox"
                    className="inline-flex items-center rounded-lg border border-primary/30 bg-primary/10 px-2 text-xs font-medium leading-none text-primary hover:bg-primary/15"
                  >
                    {numpadUnit === "k" ? "k · 000₫" : numpadUnit}
                    <span className="ml-0.5 translate-y-px opacity-60" aria-hidden>
                      ▾
                    </span>
                  </button>
                  {numpadUnitOpen ? (
                    <>
                      <button
                        type="button"
                        aria-label="Đóng đơn vị"
                        className="fixed inset-0 z-[60]"
                        onClick={() => setNumpadUnitOpen(false)}
                      />
                      <ul
                        role="listbox"
                        aria-label="Đơn vị"
                        className="absolute left-0 top-[calc(100%+6px)] z-[70] max-h-44 w-[7.5rem] overflow-y-auto rounded-xl border bg-card py-1 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.28)]"
                      >
                        {numpadUnitChoices.map(u => (
                          <li key={u}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={numpadUnit === u}
                              onClick={() => pickNumpadUnit(u)}
                              className={`flex w-full px-3 py-1.5 text-left text-sm ${
                                numpadUnit === u
                                  ? "bg-primary/10 font-medium text-primary"
                                  : "hover:bg-muted"
                              }`}
                            >
                              {u === "k" ? "k · 000₫" : u}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
                <span className="min-w-0 flex-1" aria-hidden />
                {numpadValue !== "" ? (
                  <button
                    type="button"
                    onClick={numpadClear}
                    className="inline-flex aspect-square shrink-0 items-center justify-center self-stretch rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Xóa số"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              {numpadLast ? (
                <button
                  type="button"
                  onClick={applyLastQty}
                  className="dat-si-pad__freq flex h-[2.1rem] min-w-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 px-1.5 text-xs font-semibold tabular-nums text-primary active:scale-[0.97]"
                  aria-label={`Dùng lại ${formatLastOrderQty(numpadLast)}`}
                >
                  <span className="truncate">{formatLastOrderQty(numpadLast)}</span>
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-3 pb-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => numpadDigit(d)}
                  className={STALL_PAD_KEY}
                  style={{ minHeight: "2.5rem" }}
                >
                  {d}
                </button>
              ))}
              <button type="button" onClick={numpadClear} className={STALL_PAD_MUTED} style={{ minHeight: "2.5rem" }}>
                C
              </button>
              <button
                type="button"
                onClick={() => numpadDigit("0")}
                className={STALL_PAD_KEY}
                style={{ minHeight: "2.5rem" }}
              >
                0
              </button>
              <button
                type="button"
                onClick={numpadBackspace}
                className={STALL_PAD_MUTED}
                style={{ minHeight: "2.5rem" }}
                aria-label="Xóa"
              >
                <Delete className="mx-auto h-4 w-4" />
              </button>
            </div>

            <div className="flex gap-2 px-3 pb-3">
              <Button type="button" variant="outline" className="flex-1" onClick={closeNumpad}>
                Hủy
              </Button>
              <Button type="button" variant="outline" className="flex-1" onClick={deleteNumpadItem}>
                Xóa
              </Button>
              <Button type="button" className="flex-1" onClick={confirmNumpad}>
                Lưu
              </Button>
            </div>
          </div>
        </>
      ) : null}

      <Dialog
        open={shareOpen}
        onOpenChange={open => {
          setShareOpen(open);
          if (!open) setShareStep("pin");
        }}
      >
        <DialogContent className="max-w-[92vw] rounded-xl sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display">
              {shareStep === "pin" ? "Đặt PIN nhà cung cấp" : "Gửi nhà cung cấp"}
            </DialogTitle>
          </DialogHeader>

          {shareStep === "pin" ? (
            <div className="space-y-4 py-1">
              <p className="text-xs text-muted-foreground">
                Người nhận cần PIN này để mở và cập nhật đơn. Mặc định 1234.
              </p>
              <Input
                type="text"
                inputMode="numeric"
                value={pin}
                onChange={e => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                placeholder="1234"
                className="h-11 text-center text-lg tracking-[0.35em]"
                maxLength={8}
                autoFocus
              />
              <Button
                type="button"
                className="w-full"
                disabled={saving}
                onClick={confirmPinAndShare}
              >
                {saving ? "Đang tạo…" : "Tạo link & QR"}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 py-2">
              {shareUrl && (
                <div className="rounded-xl bg-white p-3 shadow-sm">
                  <QRCodeSVG value={shareUrl} size={180} level="M" />
                </div>
              )}
              <p className="w-full break-all rounded-lg bg-muted/50 px-3 py-2 text-center text-[11px] text-muted-foreground">
                {shareUrl}
              </p>
              <p className="text-center text-xs text-muted-foreground">
                PIN: <span className="font-semibold text-foreground">{pin || "1234"}</span>
              </p>
              <Button type="button" onClick={copyLink} className="w-full gap-2">
                <Copy className="h-4 w-4" />
                Copy link
              </Button>
              <Button type="button" variant="outline" onClick={() => void openVendorPreview()} className="w-full gap-2">
                <Store className="h-4 w-4" />
                Xem như nhà cung cấp
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
