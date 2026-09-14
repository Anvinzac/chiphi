import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Download, LogOut, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { isKitchenAccount } from "@/lib/kitchenAccount";
import { importOrderCatalogFromSeed } from "@/lib/importOrderCatalog";
import { getCategoryVisual } from "@/lib/categoryVisuals";
import {
  INGREDIENT_EMOJI_CHOICES,
  defaultIngredientEmoji,
  resolveIngredientEmoji,
} from "@/lib/ingredientEmoji";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Category = {
  id: string;
  name: string;
  sort_order: number;
  source_key: string | null;
};

type Ingredient = {
  id: string;
  name: string;
  unit: string;
  category_id: string;
  subcategory: string | null;
  reference_price: number | null;
  source_key: string | null;
  emoji: string | null;
};

const KNOWN_UNITS = ["kg", "bịch", "bó", "chai", "hộp", "lon", "gói", "cái", "chục", "lạng", "g", "lít", "quả", "trái", "củ", "tá", "thùng", "túi"];

/** Sub-group keys stored in `order_ingredients.subcategory` (seeded from orderIngredientsSeed.json) → Vietnamese labels. */
const SUB_LABELS: Record<string, string> = {
  "leafy-greens": "Rau lá",
  "herbs": "Rau thơm",
  "stems-shoots": "Thân & mầm",
  "fruit-vegetables": "Rau quả",
  "root-vegetables": "Củ",
  "beans-legumes": "Đậu & hạt",
  "mushrooms": "Nấm",
  "sea-vegetables": "Rau biển",
  "tofu-products": "Chế phẩm đậu",
};
const SUB_ORDER = Object.keys(SUB_LABELS);
const subLabel = (sub: string) => SUB_LABELS[sub] ?? sub;

export default function Pantry() {
  const { user, signOut } = useAuth();
  const [cats, setCats] = useState<Category[]>([]);
  const [ings, setIngs] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState("");
  const [activeCatId, setActiveCatId] = useState("");
  const [activeSub, setActiveSub] = useState("");

  const [newIngName, setNewIngName] = useState("");
  const [newIngUnit, setNewIngUnit] = useState("kg");
  const [newIngCat, setNewIngCat] = useState("");
  const [newIngSub, setNewIngSub] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    name: "",
    unit: "",
    category_id: "",
    subcategory: "",
    emoji: "",
  });

  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState("");
  const [newCatName, setNewCatName] = useState("");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    const [c, i] = await Promise.all([
      supabase.from("order_categories").select("id, name, sort_order, source_key").eq("user_id", user.id).order("sort_order", { ascending: true }),
      supabase.from("order_ingredients").select("id, name, unit, category_id, subcategory, reference_price, source_key, emoji").eq("user_id", user.id).order("name", { ascending: true }),
    ]);
    let didSeed = false;
    if (!c.error && !i.error && (c.data?.length ?? 0) === 0 && (i.data?.length ?? 0) === 0) {
      try {
        await importOrderCatalogFromSeed(user.id);
        const [c2, i2] = await Promise.all([
          supabase.from("order_categories").select("id, name, sort_order, source_key").eq("user_id", user.id).order("sort_order", { ascending: true }),
          supabase.from("order_ingredients").select("id, name, unit, category_id, subcategory, reference_price, source_key, emoji").eq("user_id", user.id).order("name", { ascending: true }),
        ]);
        if (c2.data) setCats(c2.data as Category[]);
        if (i2.data) setIngs(i2.data as Ingredient[]);
        didSeed = true;
      } catch (err: any) {
        toast.error(err?.message || "Không tự nhập được pantry");
      }
    }
    if (didSeed) {
      setLoading(false);
      return;
    }
    if (c.data) setCats(c.data as Category[]);
    if (c.error) toast.error(c.error.message);
    if (i.data) setIngs(i.data as Ingredient[]);
    if (i.error) toast.error(i.error.message);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (cats.length === 0) return;
    if (!cats.some(c => c.id === activeCatId)) setActiveCatId(cats[0].id);
  }, [cats, activeCatId]);

  // Reset the sub-group filter whenever the category page changes, and keep
  // the add-ingredient form pointed at the page being browsed.
  useEffect(() => {
    setActiveSub("");
    setNewIngCat(activeCatId);
  }, [activeCatId]);

  // Prefill the add-form sub-group with the group being browsed.
  useEffect(() => {
    setNewIngSub(activeSub);
  }, [activeSub]);

  const ingsByCat = useMemo(() => {
    const m = new Map<string, Ingredient[]>();
    for (const ing of ings) {
      const arr = m.get(ing.category_id);
      if (arr) arr.push(ing);
      else m.set(ing.category_id, [ing]);
    }
    return m;
  }, [ings]);

  const catName = (id: string) => cats.find(c => c.id === id)?.name ?? "—";
  const countFor = (id: string) => ingsByCat.get(id)?.length ?? 0;

  const activeCat = cats.find(c => c.id === activeCatId) ?? null;
  const searchActive = filter.trim().length > 0;

  const searchResults = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (!f) return [];
    return ings.filter(ing => ing.name.toLowerCase().includes(f) || (ing.subcategory || "").toLowerCase().includes(f));
  }, [ings, filter]);

  /** Sub-groups of the active category (e.g. Rau), known keys ordered first. */
  const activeSubs = useMemo(() => {
    if (!activeCat) return [];
    const counts = new Map<string, number>();
    for (const ing of ingsByCat.get(activeCat.id) ?? []) {
      const s = ing.subcategory?.trim();
      if (!s) continue;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => {
        const ia = SUB_ORDER.indexOf(a[0]);
        const ib = SUB_ORDER.indexOf(b[0]);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a[0].localeCompare(b[0], "vi");
      })
      .map(([key, count]) => ({ key, label: subLabel(key), count }));
  }, [activeCat, ingsByCat]);

  const pageItems = useMemo(() => {
    if (searchActive) return searchResults;
    const list = ingsByCat.get(activeCatId) ?? [];
    if (!activeSub) return list;
    return list.filter(i => (i.subcategory ?? "").trim() === activeSub);
  }, [searchActive, searchResults, ingsByCat, activeCatId, activeSub]);

  // Auto-center the active chip in its row.
  const catChipRefs = useRef(new Map<string, HTMLButtonElement>());
  const subChipRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    catChipRefs.current.get(activeCatId)?.scrollIntoView({ inline: "center", behavior: "smooth", block: "nearest" });
  }, [activeCatId, cats]);
  useEffect(() => {
    if (!activeSub) return;
    subChipRefs.current.get(activeSub)?.scrollIntoView({ inline: "center", behavior: "smooth", block: "nearest" });
  }, [activeSub, activeSubs]);

  // Swipe left/right on the list surface to move between category pages.
  const swipeStart = useRef<{ x: number; y: number; t: number } | null>(null);
  const onListTouchStart = useCallback((e: React.TouchEvent) => {
    swipeStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, []);
  const onListTouchEnd = useCallback((e: React.TouchEvent) => {
    const s = swipeStart.current;
    swipeStart.current = null;
    if (!s || cats.length < 2) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    const dt = Date.now() - s.t;
    const isFlick = dt > 0 && dt < 300 && Math.abs(dx) > 8 && Math.abs(dx / dt) > 0.35;
    if ((Math.abs(dx) < 32 && !isFlick) || Math.abs(dy) > Math.abs(dx) * 0.7) return;
    const idx = cats.findIndex(c => c.id === activeCatId);
    const next = Math.max(0, Math.min(cats.length - 1, idx + (dx < 0 ? 1 : -1)));
    if (cats[next] && cats[next].id !== activeCatId) setActiveCatId(cats[next].id);
  }, [cats, activeCatId]);

  const runImport = async () => {
    if (!user || importing) return;
    setImporting(true);
    try {
      const res = await importOrderCatalogFromSeed(user.id);
      toast.success(`Đã nhập ${res.ingredients} nguyên liệu`);
      await load();
    } catch (err: any) {
      toast.error(err.message || "Nhập thất bại");
    } finally {
      setImporting(false);
    }
  };

  const addIngredient = async () => {
    if (!user) return;
    const name = newIngName.trim();
    const catId = newIngCat || cats[0]?.id;
    if (!name || !catId) { toast.error("Cần tên và danh mục"); return; }
    const sub = newIngSub.trim() || null;
    const emoji = defaultIngredientEmoji(name, sub);
    const { data, error } = await supabase.from("order_ingredients").insert({
      user_id: user.id,
      category_id: catId,
      name,
      unit: newIngUnit || "kg",
      subcategory: sub,
      emoji,
    }).select("id, name, unit, category_id, subcategory, reference_price, source_key, emoji").single();
    if (error) { toast.error(error.message); return; }
    setIngs(prev => [...prev, data as Ingredient].sort((a, b) => a.name.localeCompare(b.name, "vi")));
    setNewIngName("");
    setNewIngSub("");
  };

  const deleteIngredient = async (id: string) => {
    const { error } = await supabase.from("order_ingredients").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    setIngs(prev => prev.filter(i => i.id !== id));
  };

  const startEditIng = (ing: Ingredient) => {
    setEditingId(ing.id);
    setEditDraft({
      name: ing.name,
      unit: ing.unit,
      category_id: ing.category_id,
      subcategory: ing.subcategory || "",
      emoji: ing.emoji || "",
    });
  };

  const saveIng = async (id: string) => {
    const name = editDraft.name.trim();
    const subcategory = editDraft.subcategory.trim() || null;
    const payload = {
      name,
      unit: editDraft.unit.trim() || "kg",
      category_id: editDraft.category_id,
      subcategory,
      emoji: editDraft.emoji.trim() || defaultIngredientEmoji(name, subcategory),
      updated_at: new Date().toISOString(),
    };
    if (!payload.name || !payload.category_id) { toast.error("Thiếu tên/danh mục"); return; }
    const { error } = await supabase.from("order_ingredients").update(payload).eq("id", id);
    if (error) { toast.error(error.message); return; }
    setIngs(prev => prev.map(i => i.id === id ? { ...i, ...payload } as Ingredient : i).sort((a, b) => a.name.localeCompare(b.name, "vi")));
    setEditingId(null);
  };

  const addCategory = async () => {
    if (!user) return;
    const name = newCatName.trim();
    if (!name) return;
    const { data, error } = await supabase.from("order_categories").insert({
      user_id: user.id, name, sort_order: cats.length,
    }).select("id, name, sort_order, source_key").single();
    if (error) { toast.error(error.message); return; }
    setCats(prev => [...prev, data as Category]);
    setNewCatName("");
  };

  const renameCategory = async (id: string) => {
    const name = editingCatName.trim();
    setEditingCatId(null);
    if (!name) return;
    const { error } = await supabase.from("order_categories").update({ name, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) { toast.error(error.message); return; }
    setCats(prev => prev.map(c => c.id === id ? { ...c, name } : c));
  };

  const deleteCategory = async (id: string) => {
    if (ings.some(i => i.category_id === id)) { toast.error("Còn nguyên liệu trong danh mục"); return; }
    const { error } = await supabase.from("order_categories").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    setCats(prev => prev.filter(c => c.id !== id));
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">Đang tải…</div>;

  return (
    <div className="min-h-screen bg-background pb-6">
      <div className="sticky top-0 z-10 border-b border-border/60 bg-background/95 px-4 py-3 backdrop-blur-sm">
        <div className="mx-auto flex max-w-lg items-center gap-3">
          <Link to="/orders" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Quay lại">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-lg text-foreground">Pantry</h1>
            <p className="text-[11px] text-muted-foreground">{cats.length} danh mục · {ings.length} nguyên liệu</p>
          </div>
          <Button type="button" variant="outline" size="sm" className="gap-1.5 shrink-0" disabled={importing} onClick={runImport}>
            <Download className="h-3.5 w-3.5" />
            {importing ? "…" : "Nhập pantry"}
          </Button>
          {isKitchenAccount(user?.email) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 shrink-0"
              onClick={() => void signOut()}
            >
              <LogOut className="h-3.5 w-3.5" />
              Đăng xuất
            </Button>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-lg px-4 py-4 space-y-4">
        {!searchActive && (
          <>
            <div
              className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 py-1 no-scrollbar"
              role="tablist"
              aria-label="Danh mục nguyên liệu"
            >
              {cats.map(cat => {
                const active = cat.id === activeCatId;
                return (
                  <button
                    key={cat.id}
                    ref={el => { if (el) catChipRefs.current.set(cat.id, el); else catChipRefs.current.delete(cat.id); }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveCatId(cat.id)}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border/60 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground"
                    }`}
                  >
                    <span aria-hidden>{getCategoryVisual(cat.name).emoji}</span>
                    <span className="max-w-32 truncate">{cat.name}</span>
                    <span className={`tabular-nums ${active ? "text-primary-foreground/70" : "text-muted-foreground/60"}`}>
                      {countFor(cat.id)}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeSubs.length > 0 && (
              <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 no-scrollbar" role="tablist" aria-label="Phân nhóm">
                <button
                  type="button"
                  role="tab"
                  aria-selected={!activeSub}
                  onClick={() => setActiveSub("")}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs transition-colors ${
                    !activeSub
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border/50 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground"
                  }`}
                >
                  Tất cả
                </button>
                {activeSubs.map(s => {
                  const active = s.key === activeSub;
                  return (
                    <button
                      key={s.key}
                      ref={el => { if (el) subChipRefs.current.set(s.key, el); else subChipRefs.current.delete(s.key); }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveSub(s.key)}
                      className={`shrink-0 rounded-full border px-3 py-1 text-xs transition-colors ${
                        active
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border/50 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground"
                      }`}
                    >
                      {s.label}
                      <span className={`ml-1 text-[10px] tabular-nums ${active ? "text-primary/60" : "text-muted-foreground/50"}`}>
                        {s.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        <Input
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Lọc tên / nhóm… (tìm mọi danh mục)"
          className="h-9 text-sm"
        />

        <div className="rounded-xl border border-border/60 bg-card p-3 space-y-2">
          <p className="text-xs font-medium">Thêm nguyên liệu</p>
          <div className="grid grid-cols-[1fr_5.5rem] gap-2">
            <Input value={newIngName} onChange={e => setNewIngName(e.target.value)} placeholder="Tên" className="h-9 text-sm" />
            <Input list="pantry-units" value={newIngUnit} onChange={e => setNewIngUnit(e.target.value)} placeholder="ĐV" className="h-9 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select value={newIngCat} onChange={e => setNewIngCat(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <Input value={newIngSub} list="pantry-subs" onChange={e => setNewIngSub(e.target.value)} placeholder="Phân nhóm (tuỳ chọn)" className="h-9 text-xs" />
          </div>
          <datalist id="pantry-units">
            {KNOWN_UNITS.map(u => <option key={u} value={u} />)}
          </datalist>
          <datalist id="pantry-subs">
            {SUB_ORDER.map(k => <option key={k} value={k} label={SUB_LABELS[k]} />)}
          </datalist>
          <Button type="button" size="sm" onClick={addIngredient} className="gap-1 w-full">
            <Plus className="h-3.5 w-3.5" /> Thêm
          </Button>
        </div>

        <div
          className="min-h-[38vh] space-y-2 rounded-xl border border-border/60 bg-card p-3"
          onTouchStart={onListTouchStart}
          onTouchEnd={onListTouchEnd}
        >
          <p className="text-xs font-medium">
            {searchActive
              ? `Kết quả · ${pageItems.length} món`
              : activeCat
                ? `${activeCat.name}${activeSub ? ` · ${subLabel(activeSub)}` : ""} · ${pageItems.length} món`
                : "Nguyên liệu"}
          </p>
          {pageItems.map(ing => (
            <div key={ing.id} className="rounded-lg border border-border/50 bg-background px-3 py-2.5">
              {editingId === ing.id ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-[1fr_5rem] gap-2">
                    <Input value={editDraft.name} onChange={e => setEditDraft(p => ({ ...p, name: e.target.value }))} className="h-8 text-sm" />
                    <Input list="pantry-units" value={editDraft.unit} onChange={e => setEditDraft(p => ({ ...p, unit: e.target.value }))} className="h-8 text-sm" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={editDraft.category_id} onChange={e => setEditDraft(p => ({ ...p, category_id: e.target.value }))} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
                      {cats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <Input list="pantry-subs" value={editDraft.subcategory} onChange={e => setEditDraft(p => ({ ...p, subcategory: e.target.value }))} placeholder="Phân nhóm" className="h-8 text-xs" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border bg-card text-lg" aria-hidden>
                      {resolveIngredientEmoji(editDraft.emoji, editDraft.name, editDraft.subcategory)}
                    </span>
                    <Input
                      value={editDraft.emoji}
                      onChange={e => setEditDraft(p => ({ ...p, emoji: e.target.value }))}
                      placeholder="Emoji"
                      className="h-8 flex-1 text-sm"
                      maxLength={8}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {INGREDIENT_EMOJI_CHOICES.slice(0, 24).map(em => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEditDraft(p => ({ ...p, emoji: em }))}
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-sm ${
                          editDraft.emoji === em ? "bg-primary/15 ring-1 ring-primary/40" : "hover:bg-muted"
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" onClick={() => saveIng(ing.id)}>Lưu</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>Huỷ</Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/30 text-lg" onClick={() => startEditIng(ing)} aria-label={`Đổi emoji ${ing.name}`}>
                    {resolveIngredientEmoji(ing.emoji, ing.name, ing.subcategory)}
                  </button>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => startEditIng(ing)}>
                    <p className="text-sm font-medium truncate">{ing.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {searchActive && `${catName(ing.category_id)} · `}
                      {ing.subcategory?.trim() ? `${subLabel(ing.subcategory.trim())} · ` : ""}
                      {ing.unit}
                    </p>
                  </button>
                  <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted" aria-label="Sửa" onClick={() => startEditIng(ing)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Xóa" onClick={() => deleteIngredient(ing.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
          {pageItems.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {searchActive ? "Không có kết quả" : "Không có nguyên liệu trong nhóm này"}
            </p>
          )}
          {!searchActive && cats.length > 1 && (
            <p className="pt-1 text-center text-[10px] text-muted-foreground/60">Vuốt trái / phải để đổi danh mục</p>
          )}
        </div>

        <div className="rounded-xl border border-border/60 bg-card p-3 space-y-3">
          <p className="text-xs font-medium">Danh mục</p>
          <div className="flex gap-2">
            <Input value={newCatName} onChange={e => setNewCatName(e.target.value)} placeholder="Tên danh mục mới" className="h-9 flex-1 text-sm" onKeyDown={e => e.key === "Enter" && addCategory()} />
            <Button type="button" size="sm" onClick={addCategory} className="gap-1 shrink-0"><Plus className="h-3.5 w-3.5" /> Thêm</Button>
          </div>
          <ul className="space-y-1.5">
            {cats.map(cat => (
              <li key={cat.id} className="flex items-center gap-2 rounded-lg border border-border/50 bg-background px-3 py-2">
                {editingCatId === cat.id ? (
                  <Input autoFocus value={editingCatName} onChange={e => setEditingCatName(e.target.value)} onBlur={() => renameCategory(cat.id)} onKeyDown={e => { if (e.key === "Enter") renameCategory(cat.id); if (e.key === "Escape") setEditingCatId(null); }} className="h-8 flex-1" />
                ) : (
                  <button type="button" className="flex-1 text-left text-sm font-medium" onClick={() => { setEditingCatId(cat.id); setEditingCatName(cat.name); }}>
                    {cat.name}
                    <span className="ml-2 text-[10px] font-normal text-muted-foreground">{ings.filter(i => i.category_id === cat.id).length} món</span>
                  </button>
                )}
                <button type="button" onClick={() => deleteCategory(cat.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Xóa danh mục"><Trash2 className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
