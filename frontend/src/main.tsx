import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Check,
  ChevronDown,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import "./styles.css";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:8000";
const statuses = ["new", "paid", "shipped", "cancelled"] as const;
const statusLabels: Record<OrderStatus, string> = {
  new: "Новый",
  paid: "Оплачен",
  shipped: "Отгружен",
  cancelled: "Отменен",
};
const nextStatuses: Record<OrderStatus, OrderStatus[]> = {
  new: ["paid", "cancelled"],
  paid: ["shipped", "cancelled"],
  shipped: [],
  cancelled: [],
};

type OrderStatus = (typeof statuses)[number];
type SortDirection = "asc" | "desc";

type OrderItemInput = {
  product: string;
  quantity: number;
  price: string;
};

type OrderItem = {
  id: string;
  product: string;
  quantity: number;
  price: string;
};

type OrderSummary = {
  id: string;
  number: string;
  client: string;
  order_date: string;
  status: OrderStatus;
  total: string;
  items_count: number;
  created_at: string;
  updated_at: string;
};

type OrderDetail = OrderSummary & {
  items: OrderItem[];
};

type OrdersPage = {
  orders: OrderSummary[];
  total: number;
  page: number;
  page_size: number;
};

type OrderPayload = {
  number: string;
  client: string;
  order_date: string;
  status: OrderStatus;
  items: Array<{
    product: string;
    quantity: number;
    price: string;
  }>;
};

type Toast = {
  tone: "ok" | "error";
  text: string;
};

function ScrambleText({ label }: { label: string }) {
  return (
    <span aria-hidden="true" className="scrambleText">
      {Array.from(label).map((character, index) => (
        <ScrambleCharacter key={`${label}-${character}-${index}`} character={character} />
      ))}
    </span>
  );
}

function ScrambleCharacter({ character }: { character: string }) {
  const [visible, setVisible] = useState(character);
  const intervalRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+-=<>?/[]{}";

  useEffect(() => {
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  if (character === " ") {
    return <span className="scrambleSpace" />;
  }

  const startScramble = () => {
    if (intervalRef.current) window.clearInterval(intervalRef.current);
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);

    intervalRef.current = window.setInterval(() => {
      const randomIndex = Math.floor(Math.random() * chars.length);
      setVisible(chars[randomIndex]);
    }, 42);

    timeoutRef.current = window.setTimeout(() => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      intervalRef.current = null;
      setVisible(character);
    }, 1650);
  };

  return (
    <span className="scrambleChar" onPointerEnter={startScramble}>
      {visible}
    </span>
  );
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { detail?: string } | null;
    throw new Error(errorBody?.detail ?? `Ошибка запроса: ${response.status}`);
  }

  return (await response.json()) as T;
}

function emptyItem(): OrderItemInput {
  return { product: "", quantity: 1, price: "0.00" };
}

function createDraft(order?: OrderDetail): OrderPayload {
  if (!order) {
    return {
      number: "",
      client: "",
      order_date: new Date().toISOString().slice(0, 10),
      status: "new",
      items: [emptyItem()],
    };
  }

  return {
    number: order.number,
    client: order.client,
    order_date: order.order_date,
    status: order.status,
    items: order.items.map((item) => ({
      product: item.product,
      quantity: item.quantity,
      price: item.price,
    })),
  };
}

function formatMoney(value: string | number) {
  return Number(value).toLocaleString("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 2,
  });
}

function App() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selected, setSelected] = useState<OrderDetail | null>(null);
  const [editingOrder, setEditingOrder] = useState<OrderDetail | null>(null);
  const [draft, setDraft] = useState<OrderPayload>(() => createDraft());
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [sort, setSort] = useState<SortDirection>("desc");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [showSplash, setShowSplash] = useState(true);

  const totalSum = useMemo(
    () => orders.reduce((sum, order) => sum + Number(order.total), 0),
    [orders],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setShowSplash(false), 1500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [search, statusFilter, sort]);

  async function loadOrders(nextSelectedId?: string) {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        sort,
        all: "true",
      });
      if (search.trim()) params.set("search", search.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      const page = await requestJson<OrdersPage>(`/orders?${params.toString()}`);
      setOrders(page.orders);

      const selectedInCurrentList = page.orders.some((order) => order.id === selected?.id);
      const targetId = nextSelectedId ?? (selectedInCurrentList ? selected?.id : page.orders[0]?.id);
      if (targetId) {
        const detail = await requestJson<OrderDetail>(`/orders/${targetId}`);
        setSelected(detail);
      } else {
        setSelected(null);
      }
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Не удалось загрузить заказы");
    } finally {
      setLoading(false);
    }
  }

  async function deleteSelectedOrder() {
    if (!selected) return;
    const confirmed = window.confirm(`Удалить заказ ${selected.number}?`);
    if (!confirmed) return;

    try {
      await fetch(`${API_URL}/orders/${selected.id}`, { method: "DELETE" }).then((response) => {
        if (!response.ok) throw new Error(`Ошибка удаления: ${response.status}`);
      });
      setSelected(null);
      setEditingOrder(null);
      notify("ok", "Заказ удален");
      await loadOrders();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Не удалось удалить заказ");
    }
  }

  function notify(tone: Toast["tone"], text: string) {
    setToast({ tone, text });
    window.setTimeout(() => setToast(null), 2800);
  }

  function startCreate() {
    setEditingOrder(null);
    setDraft(createDraft());
  }

  async function startEdit(order: OrderDetail) {
    setEditingOrder(order);
    setDraft(createDraft(order));
  }

  function updateItem(index: number, patch: Partial<OrderPayload["items"][number]>) {
    setDraft((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    }));
  }

  function removeItem(index: number) {
    setDraft((current) => ({
      ...current,
      items: current.items.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  function validateDraft(): string | null {
    if (!draft.number.trim()) return "Укажите номер заказа";
    if (!draft.client.trim()) return "Укажите клиента";
    if (!draft.order_date) return "Укажите дату";
    if (draft.items.length === 0) return "Добавьте хотя бы одну позицию";
    const invalidItem = draft.items.find(
      (item) => !item.product.trim() || item.quantity <= 0 || Number(item.price) < 0,
    );
    if (invalidItem) return "Проверьте товары, количество и цену";
    return null;
  }

  async function saveOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateDraft();
    if (validationError) {
      notify("error", validationError);
      return;
    }

    setSaving(true);
    try {
      const body = JSON.stringify({
        ...draft,
        number: draft.number.trim(),
        client: draft.client.trim(),
        items: draft.items.map((item) => ({
          product: item.product.trim(),
          quantity: Number(item.quantity),
          price: Number(item.price).toFixed(2),
        })),
      });
      const saved = editingOrder
        ? await requestJson<OrderDetail>(`/orders/${editingOrder.id}`, { method: "PUT", body })
        : await requestJson<OrderDetail>("/orders", { method: "POST", body });

      setEditingOrder(null);
      setDraft(createDraft());
      notify("ok", editingOrder ? "Заказ обновлен" : "Заказ создан");
      await loadOrders(saved.id);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Не удалось сохранить заказ");
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(statusValue: OrderStatus) {
    if (!selected) return;
    try {
      const updated = await requestJson<OrderDetail>(`/orders/${selected.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: statusValue }),
      });
      setSelected(updated);
      notify("ok", "Статус обновлен");
      await loadOrders(updated.id);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Не удалось сменить статус");
    }
  }

  return (
    <>
      {showSplash && (
        <div className="splash">
          <div className="splashText">Тестовое задание Дмитриев Андрей</div>
        </div>
      )}
      <main className="appShell" aria-busy={loading}>
        <header className="topbar">
          <a className="signature" href="#orders" aria-label="Тестовое задание Дмитриев Андрей">
            <ScrambleText label="Тестовое задание Дмитриев Андрей" />
          </a>
          <button className="primaryButton" type="button" onClick={startCreate}>
            <Plus size={18} />
            Новый заказ
          </button>
        </header>

        <section className="metrics" aria-label="Сводка заказов">
          <div>
            <span>Заказы</span>
            <strong>{orders.length}</strong>
          </div>
          <div>
            <span>Общая сумма</span>
            <strong>{formatMoney(totalSum)}</strong>
          </div>
          <div>
            <span>Выбрано</span>
            <strong>{selected ? selected.number : "Нет"}</strong>
          </div>
        </section>

        <section className="workspace" id="orders">
          <div className="panel listPanel">
            <div className="toolbar">
              <label className="searchBox">
                <Search size={17} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Номер или клиент"
                />
              </label>
              <label className="selectBox">
                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as OrderStatus | "all")}
                >
                  <option value="all">Все статусы</option>
                  {statuses.map((statusValue) => (
                    <option key={statusValue} value={statusValue}>
                      {statusLabels[statusValue]}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </label>
              <button
                className="iconButton"
                type="button"
                aria-label="Поменять сортировку"
                title="Поменять сортировку"
                onClick={() => setSort((current) => (current === "desc" ? "asc" : "desc"))}
              >
                <RefreshCw size={17} />
              </button>
            </div>

            <div className="ordersTable" role="table">
              <div className="tableHead" role="row">
                <span>Номер</span>
                <span>Клиент</span>
                <span>Дата</span>
                <span>Статус</span>
                <span>Сумма</span>
              </div>
              {loading ? (
                <div className="emptyState">Загрузка заказов</div>
              ) : orders.length === 0 ? (
                <div className="emptyState">Заказы не найдены</div>
              ) : (
                orders.map((order) => (
                  <button
                    className={`orderRow ${selected?.id === order.id ? "active" : ""}`}
                    type="button"
                    key={order.id}
                    onClick={async () => {
                      const detail = await requestJson<OrderDetail>(`/orders/${order.id}`);
                      setSelected(detail);
                    }}
                  >
                    <span>{order.number}</span>
                    <span>{order.client}</span>
                    <span>{new Date(order.order_date).toLocaleDateString("ru-RU")}</span>
                    <span className={`statusPill ${order.status}`}>{statusLabels[order.status]}</span>
                    <span>{formatMoney(order.total)}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          <aside className="panel detailPanel">
            {selected ? (
              <>
                <div className="detailHeader">
                  <div>
                    <span className="eyebrow">Детали заказа</span>
                    <h1>{selected.number}</h1>
                    <p>{selected.client}</p>
                  </div>
                  <div className="detailActions">
                    <button
                      className="iconButton"
                      type="button"
                      aria-label="Редактировать заказ"
                      title="Редактировать заказ"
                      onClick={() => void startEdit(selected)}
                    >
                      <Edit3 size={18} />
                    </button>
                    <button
                      className="iconButton danger"
                      type="button"
                      aria-label="Удалить заказ"
                      title="Удалить заказ"
                      onClick={() => void deleteSelectedOrder()}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>

                <div className="detailGrid">
                  <div>
                    <span>Дата</span>
                    <strong>{new Date(selected.order_date).toLocaleDateString("ru-RU")}</strong>
                  </div>
                  <div>
                    <span>Статус</span>
                    <strong>{statusLabels[selected.status]}</strong>
                  </div>
                  <div>
                    <span>Позиций</span>
                    <strong>{selected.items_count}</strong>
                  </div>
                  <div>
                    <span>Итого</span>
                    <strong>{formatMoney(selected.total)}</strong>
                  </div>
                </div>

                <div className="statusActions">
                  {nextStatuses[selected.status].length === 0 ? (
                    <span className="muted">Дальше статус не меняется</span>
                  ) : (
                    nextStatuses[selected.status].map((statusValue) => (
                      <button
                        className="secondaryButton"
                        type="button"
                        key={statusValue}
                        onClick={() => void changeStatus(statusValue)}
                      >
                        <Check size={16} />
                        {statusLabels[statusValue]}
                      </button>
                    ))
                  )}
                </div>

                <div className="itemsList">
                  {selected.items.map((item) => (
                    <div className="itemLine" key={item.id}>
                      <div>
                        <strong>{item.product}</strong>
                        <span>
                          {item.quantity} x {formatMoney(item.price)}
                        </span>
                      </div>
                      <b>{formatMoney(Number(item.price) * item.quantity)}</b>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="emptyState">Выберите заказ из списка</div>
            )}
          </aside>
        </section>

        <section className="panel editorPanel">
          <form onSubmit={(event) => void saveOrder(event)}>
            <div className="formHeader">
              <div>
                <span className="eyebrow">Редактор</span>
                <h2>{editingOrder ? "Изменить заказ" : "Создать заказ"}</h2>
              </div>
              {editingOrder && (
                <button className="iconButton" type="button" onClick={startCreate} aria-label="Закрыть">
                  <X size={18} />
                </button>
              )}
            </div>

            <div className="formGrid">
              <label>
                Номер
                <input
                  value={draft.number}
                  onChange={(event) => setDraft({ ...draft, number: event.target.value })}
                  placeholder="ORD-1004"
                />
              </label>
              <label>
                Клиент
                <input
                  value={draft.client}
                  onChange={(event) => setDraft({ ...draft, client: event.target.value })}
                  placeholder="Название клиента"
                />
              </label>
              <label>
                Дата
                <input
                  type="date"
                  value={draft.order_date}
                  onChange={(event) => setDraft({ ...draft, order_date: event.target.value })}
                />
              </label>
              <label>
                Статус
                <select
                  value={draft.status}
                  onChange={(event) => setDraft({ ...draft, status: event.target.value as OrderStatus })}
                >
                  {statuses.map((statusValue) => (
                    <option value={statusValue} key={statusValue}>
                      {statusLabels[statusValue]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="itemsEditor">
              <div className="itemsEditorHead">
                <span>Позиции</span>
                <button
                  className="secondaryButton"
                  type="button"
                  onClick={() => setDraft((current) => ({ ...current, items: [...current.items, emptyItem()] }))}
                >
                  <Plus size={16} />
                  Добавить
                </button>
              </div>

              {draft.items.map((item, index) => (
                <div className="itemEditorRow" key={`${index}-${item.product}`}>
                  <label>
                    Товар
                    <input
                      value={item.product}
                      onChange={(event) => updateItem(index, { product: event.target.value })}
                    />
                  </label>
                  <label>
                    Количество
                    <input
                      min={1}
                      type="number"
                      value={item.quantity}
                      onChange={(event) => updateItem(index, { quantity: Number(event.target.value) })}
                    />
                  </label>
                  <label>
                    Цена
                    <input
                      min={0}
                      step="0.01"
                      type="number"
                      value={item.price}
                      onChange={(event) => updateItem(index, { price: event.target.value })}
                    />
                  </label>
                  <button
                    className="iconButton danger"
                    type="button"
                    aria-label="Удалить позицию"
                    title="Удалить позицию"
                    disabled={draft.items.length === 1}
                    onClick={() => removeItem(index)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
            </div>

            <button className="primaryButton submitButton" type="submit" disabled={saving}>
              <Send size={17} />
              {saving ? "Сохранение" : "Сохранить"}
            </button>
          </form>
        </section>
      </main>

      {toast && <div className={`toast ${toast.tone}`}>{toast.text}</div>}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
