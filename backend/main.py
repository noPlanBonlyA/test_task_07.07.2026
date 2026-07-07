import os
from contextlib import asynccontextmanager
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

import asyncpg
from fastapi import FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator


DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://orders_user:orders_password@localhost:5432/orders_catalog",
)

OrderStatus = Literal["new", "paid", "shipped", "cancelled"]
SortDirection = Literal["asc", "desc"]

STATUS_FLOW: dict[str, set[str]] = {
    "new": {"paid", "cancelled"},
    "paid": {"shipped", "cancelled"},
    "shipped": set(),
    "cancelled": set(),
}


class OrderItemIn(BaseModel):
    product: str = Field(min_length=1, max_length=160)
    quantity: int = Field(gt=0, le=100_000)
    price: Decimal = Field(ge=0, max_digits=12, decimal_places=2)

    @field_validator("product")
    @classmethod
    def strip_product(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("product is required")
        return stripped


class OrderBase(BaseModel):
    number: str = Field(min_length=1, max_length=60)
    client: str = Field(min_length=1, max_length=160)
    order_date: date
    status: OrderStatus = "new"

    @field_validator("number", "client")
    @classmethod
    def strip_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("field is required")
        return stripped


class OrderCreate(OrderBase):
    items: list[OrderItemIn] = Field(min_length=1)


class OrderUpdate(OrderBase):
    items: list[OrderItemIn] = Field(min_length=1)


class StatusUpdate(BaseModel):
    status: OrderStatus


class OrderItemOut(OrderItemIn):
    id: UUID

    model_config = ConfigDict(from_attributes=True)


class OrderSummary(OrderBase):
    id: UUID
    total: Decimal
    items_count: int
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OrderDetail(OrderSummary):
    items: list[OrderItemOut]


class OrdersPage(BaseModel):
    orders: list[OrderSummary]
    total: int
    page: int
    page_size: int


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = await asyncpg.create_pool(DATABASE_URL, min_size=1, max_size=10)
    async with app.state.pool.acquire() as connection:
        await initialize_database(connection)
    yield
    await app.state.pool.close()


app = FastAPI(title="Orders Catalog API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def initialize_database(connection: asyncpg.Connection) -> None:
    await connection.execute(
        """
        CREATE EXTENSION IF NOT EXISTS pgcrypto;

        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'order_status') THEN
                CREATE TYPE order_status AS ENUM ('new', 'paid', 'shipped', 'cancelled');
            END IF;
        END $$;

        CREATE TABLE IF NOT EXISTS orders (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            number TEXT NOT NULL UNIQUE,
            client TEXT NOT NULL,
            order_date DATE NOT NULL,
            status order_status NOT NULL DEFAULT 'new',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );

        CREATE TABLE IF NOT EXISTS order_items (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            product TEXT NOT NULL,
            quantity INTEGER NOT NULL CHECK (quantity > 0),
            price NUMERIC(12, 2) NOT NULL CHECK (price >= 0)
        );

        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
        CREATE INDEX IF NOT EXISTS idx_orders_order_date ON orders(order_date);
        CREATE INDEX IF NOT EXISTS idx_orders_search ON orders USING gin (
            to_tsvector('simple', number || ' ' || client)
        );
        CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);
        """
    )

    await connection.execute(
        """
        INSERT INTO orders (number, client, order_date, status)
        VALUES
            ('ORD-1001', 'Aurora Studio', CURRENT_DATE - INTERVAL '4 days', 'new'),
            ('ORD-1002', 'Northwind Retail', CURRENT_DATE - INTERVAL '2 days', 'paid'),
            ('ORD-1003', 'Black Orchid Labs', CURRENT_DATE - INTERVAL '1 day', 'shipped')
        ON CONFLICT (number) DO NOTHING;

        INSERT INTO order_items (order_id, product, quantity, price)
        SELECT o.id, item.product, item.quantity, item.price
        FROM orders o
        JOIN (
            VALUES
                ('ORD-1001', 'Mechanical keyboard', 2, 12990.00::numeric),
                ('ORD-1001', 'USB-C dock', 1, 7990.00::numeric),
                ('ORD-1002', 'Monitor arm', 4, 4590.00::numeric),
                ('ORD-1002', 'Desk mat', 6, 1890.00::numeric),
                ('ORD-1003', 'Noise cancelling headset', 3, 15490.00::numeric)
        ) AS item(number, product, quantity, price) ON item.number = o.number
        WHERE NOT EXISTS (
            SELECT 1 FROM order_items existing WHERE existing.order_id = o.id
        );
        """
    )


def serialize_order(row: asyncpg.Record) -> dict:
    return {
        "id": row["id"],
        "number": row["number"],
        "client": row["client"],
        "order_date": row["order_date"],
        "status": row["status"],
        "total": row["total"],
        "items_count": row["items_count"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def build_order_list_sql(
    search: str | None,
    order_status: OrderStatus | None,
    sort: SortDirection,
    all_orders: bool,
    page: int,
    page_size: int,
) -> tuple[str, str, list[object]]:
    where_parts: list[str] = []
    params: list[object] = []

    if search:
        params.append(f"%{search.strip()}%")
        where_parts.append(f"(o.number ILIKE ${len(params)} OR o.client ILIKE ${len(params)})")

    if order_status:
        params.append(order_status)
        where_parts.append(f"o.status = ${len(params)}::order_status")

    where_clause = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
    order_direction = "ASC" if sort == "asc" else "DESC"

    limit_clause = ""
    if not all_orders:
        params.append(page_size)
        limit_position = len(params)
        params.append((page - 1) * page_size)
        offset_position = len(params)
        limit_clause = f"LIMIT ${limit_position} OFFSET ${offset_position}"

    data_sql = f"""
        SELECT
            o.id,
            o.number,
            o.client,
            o.order_date,
            o.status::text AS status,
            o.created_at,
            o.updated_at,
            COALESCE(SUM(oi.quantity * oi.price), 0)::numeric(12, 2) AS total,
            COUNT(oi.id)::int AS items_count
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        {where_clause}
        GROUP BY o.id
        ORDER BY o.order_date {order_direction}, o.created_at {order_direction}
        {limit_clause}
    """

    count_sql = f"SELECT COUNT(*)::int FROM orders o {where_clause}"
    return data_sql, count_sql, params


async def fetch_order_detail(connection: asyncpg.Connection, order_id: UUID) -> OrderDetail:
    order_row = await connection.fetchrow(
        """
        SELECT
            o.id,
            o.number,
            o.client,
            o.order_date,
            o.status::text AS status,
            o.created_at,
            o.updated_at,
            COALESCE(SUM(oi.quantity * oi.price), 0)::numeric(12, 2) AS total,
            COUNT(oi.id)::int AS items_count
        FROM orders o
        LEFT JOIN order_items oi ON oi.order_id = o.id
        WHERE o.id = $1
        GROUP BY o.id
        """,
        order_id,
    )
    if not order_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")

    item_rows = await connection.fetch(
        """
        SELECT id, product, quantity, price
        FROM order_items
        WHERE order_id = $1
        ORDER BY product ASC, id ASC
        """,
        order_id,
    )
    payload = serialize_order(order_row)
    payload["items"] = [dict(row) for row in item_rows]
    return OrderDetail.model_validate(payload)


async def insert_items(
    connection: asyncpg.Connection,
    order_id: UUID,
    items: list[OrderItemIn],
) -> None:
    await connection.executemany(
        """
        INSERT INTO order_items (order_id, product, quantity, price)
        VALUES ($1, $2, $3, $4)
        """,
        [(order_id, item.product, item.quantity, item.price) for item in items],
    )


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/orders", response_model=OrdersPage)
async def list_orders(
    search: str | None = Query(default=None, max_length=160),
    status_filter: OrderStatus | None = Query(default=None, alias="status"),
    sort: SortDirection = "desc",
    all_orders: bool = Query(default=False, alias="all"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
) -> OrdersPage:
    data_sql, count_sql, params = build_order_list_sql(
        search,
        status_filter,
        sort,
        all_orders,
        page,
        page_size,
    )
    count_params = params[:-2] if not all_orders else params

    async with app.state.pool.acquire() as connection:
        rows = await connection.fetch(data_sql, *params)
        total = await connection.fetchval(count_sql, *count_params)

    effective_page_size = total if all_orders and total > 0 else page_size
    return OrdersPage(
        orders=[OrderSummary.model_validate(serialize_order(row)) for row in rows],
        total=total,
        page=1 if all_orders else page,
        page_size=effective_page_size,
    )


@app.get("/orders/{order_id}", response_model=OrderDetail)
async def get_order(order_id: UUID) -> OrderDetail:
    async with app.state.pool.acquire() as connection:
        return await fetch_order_detail(connection, order_id)


@app.post("/orders", response_model=OrderDetail, status_code=status.HTTP_201_CREATED)
async def create_order(payload: OrderCreate) -> OrderDetail:
    async with app.state.pool.acquire() as connection:
        async with connection.transaction():
            try:
                row = await connection.fetchrow(
                    """
                    INSERT INTO orders (number, client, order_date, status)
                    VALUES ($1, $2, $3, $4::order_status)
                    RETURNING id
                    """,
                    payload.number,
                    payload.client,
                    payload.order_date,
                    payload.status,
                )
            except asyncpg.UniqueViolationError as exc:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Order number already exists",
                ) from exc

            await insert_items(connection, row["id"], payload.items)
            return await fetch_order_detail(connection, row["id"])


@app.put("/orders/{order_id}", response_model=OrderDetail)
async def update_order(order_id: UUID, payload: OrderUpdate) -> OrderDetail:
    async with app.state.pool.acquire() as connection:
        async with connection.transaction():
            try:
                row = await connection.fetchrow(
                    """
                    UPDATE orders
                    SET number = $2,
                        client = $3,
                        order_date = $4,
                        status = $5::order_status,
                        updated_at = now()
                    WHERE id = $1
                    RETURNING id
                    """,
                    order_id,
                    payload.number,
                    payload.client,
                    payload.order_date,
                    payload.status,
                )
            except asyncpg.UniqueViolationError as exc:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Order number already exists",
                ) from exc

            if not row:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")

            await connection.execute("DELETE FROM order_items WHERE order_id = $1", order_id)
            await insert_items(connection, order_id, payload.items)
            return await fetch_order_detail(connection, order_id)


@app.patch("/orders/{order_id}/status", response_model=OrderDetail)
async def change_order_status(order_id: UUID, payload: StatusUpdate) -> OrderDetail:
    async with app.state.pool.acquire() as connection:
        async with connection.transaction():
            current_status = await connection.fetchval(
                "SELECT status::text FROM orders WHERE id = $1",
                order_id,
            )
            if current_status is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")

            if payload.status != current_status and payload.status not in STATUS_FLOW[current_status]:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Cannot change status from {current_status} to {payload.status}",
                )

            await connection.execute(
                "UPDATE orders SET status = $2::order_status, updated_at = now() WHERE id = $1",
                order_id,
                payload.status,
            )
            return await fetch_order_detail(connection, order_id)


@app.delete("/orders/{order_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_order(order_id: UUID) -> None:
    async with app.state.pool.acquire() as connection:
        result = await connection.execute("DELETE FROM orders WHERE id = $1", order_id)
        deleted_count = int(result.split()[-1])
        if deleted_count == 0:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Order not found")
