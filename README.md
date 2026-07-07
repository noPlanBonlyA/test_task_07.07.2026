# Каталог заказов

Тестовое задание Дмитриев Андрей.

## Стек

- Backend: FastAPI, PostgreSQL, asyncpg, чистый SQL без ORM.
- Frontend: React + TypeScript + Vite.
- UI: минималистичная палитра Jet Black `#1D1D1D` и Orchid `#E5BDDF`.

## Что реализовано

- Список заказов с поиском по номеру/клиенту, фильтром по статусу и сортировкой по дате.
- Детали заказа: шапка, позиции, сумма.
- Создание и редактирование заказа вместе с позициями.
- Удаление заказа.
- Смена статуса по цепочке `new -> paid -> shipped`, отмена доступна из `new` и `paid`.
- Сумма считается на backend в SQL через `SUM(quantity * price)`.
- При загрузке показывается надпись `Тестовое задание Дмитриев Андрей`, затем этот же заголовок работает с text-scramble hover-анимацией.

## Решения и почему

- Обновление заказа с позициями выполняется в одной транзакции: шапка обновляется, старые позиции удаляются, новый набор вставляется заново. Так форма сохраняется одним действием, а удаленные и новые строки обрабатываются предсказуемо.
- Сумма заказа не хранится в таблице `orders`, а считается в SQL через `SUM(quantity * price)`. Так сумма всегда соответствует текущим позициям.
- Поиск, фильтр и сортировка сделаны одним endpoint `/orders`. Значения передаются параметрами asyncpg, а направление сортировки берется только из allow-list `asc/desc`, чтобы не собирать небезопасный SQL.
- Статусы ограничены простой цепочкой `new -> paid -> shipped`; отмена доступна из `new` и `paid`. Это делает переходы понятными и защищает от случайных некорректных смен статуса.
## Запуск

1. Запустить PostgreSQL:

```bash
docker compose up -d
```

2. Запустить backend:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload
```

3. Запустить frontend:

```bash
cd frontend
npm install
npm run dev
```

Frontend будет доступен на `http://localhost:5173`, API на `http://localhost:8000`.

При первом запуске backend сам создаст таблицы и добавит несколько тестовых заказов.


Архитектура в тестовом задании сделана для удобства проверки, на самом деле архитектура могла быть такой:

backend/
  main.py
  db.py
  schemas.py
  repositories/orders.py
  routers/orders.py
  migrations/001_init.sql

frontend/
  src/
    api/orders.ts
    types/orders.ts
    components/
      ScrambleText.tsx
      OrdersTable.tsx
      OrderDetails.tsx
      OrderForm.tsx
    App.tsx
