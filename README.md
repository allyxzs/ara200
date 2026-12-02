<div align="center">
  <img src="public/assets/ara-200-logo.png" alt="ARA 200" width="560" />
  <h1>Distributed Rate Limiter</h1>
  <p><strong>Tráfego sob controle. Sem surpresas.</strong></p>
  <p>Middleware Express com janela deslizante, Redis e decisão atômica para múltiplas instâncias.</p>
  <p>
    <img src="https://img.shields.io/badge/Node.js-20%2B-43853d?logo=node.js&logoColor=white" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Redis-7.x-dc382d?logo=redis&logoColor=white" alt="Redis" />
    <img src="https://img.shields.io/badge/License-MIT-ef2530" alt="MIT" />
  </p>
</div>

## Painel de controle

O painel interativo permite disparar requisições, consumir a cota e observar respostas aceitas ou bloqueadas em tempo real.

<div align="center">
  <img src="docs/dashboard-preview.png" alt="Prévia do painel de controle do ARA 200" width="900" />
  <p><em>Visão geral · métricas · teste de limite · atividade recente</em></p>
  <img src="docs/rate-limit-demo.gif" alt="Animação do botão de teste de limite" width="720" />
</div>

## Como funciona

O ARA 200 implementa **Sliding Window Log** usando Redis Sorted Sets. Cada chamada recebe um timestamp; eventos mais antigos que a janela são removidos antes da contagem. A limpeza, contagem e inserção ficam em um único script Lua, portanto operações concorrentes em diferentes réplicas compartilham uma decisão consistente.

```mermaid
sequenceDiagram
    participant C as Cliente
    participant M as Middleware
    participant R as Redis
    C->>M: Requisição + identidade
    M->>R: Script Lua atômico
    Note over R: Remove expirados · conta · registra
    R-->>M: Permitido ou limite excedido
    alt Cota disponível
        M-->>C: Segue para a rota + cabeçalhos
    else Cota esgotada
        M-->>C: 429 + Retry-After
    end
```

### Recursos

- **Distribuído:** uma cota por IP, token ou chave de API, compartilhada por todas as instâncias.
- **Preciso:** janela móvel por evento, sem os saltos de limite comuns em janelas fixas.
- **Seguro sob concorrência:** script Lua serializa cada decisão no Redis.
- **HTTP padrão:** `X-RateLimit-*`, `RateLimit-*`, `RateLimit-Policy` e `Retry-After`.
- **Flexível:** prefixos por política, gerador de identidade, exclusão de rotas e resposta de bloqueio customizada.
- **Demonstração incluída:** painel de controle e endpoints de exemplo.

## Integração Express

```ts
import Redis from 'ioredis';
import { rateLimit } from './limiter';

const redis = new Redis(process.env.REDIS_URL);
app.set('trust proxy', 1); // apenas se houver um proxy confiável na frente

app.get('/api/private', rateLimit(redis, {
  limit: 100,
  windowMs: 60_000,
  keyPrefix: 'api:private',
  keyGenerator: req => req.header('x-api-key') || req.ip,
}), handler);
```

A identidade é usada como parte da chave Redis. Em produção, valide e normalize chaves fornecidas pelo cliente, configure o número correto de proxies confiáveis e evite confiar em `X-Forwarded-For` enviado diretamente da internet.

### Exemplo de resposta bloqueada

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 24
X-RateLimit-Limit: 10
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1796150424
RateLimit-Limit: 10
RateLimit-Remaining: 0
RateLimit-Reset: 24
RateLimit-Policy: 10;w=60
```

```json
{
  "error": "Too many requests",
  "message": "Request limit exceeded. Try again later.",
  "retryAfter": 24
}
```

## Endpoints da demonstração

| Rota | Política | Identidade |
| --- | --- | --- |
| `GET /api/health` | Sem limite | Estado do serviço e Redis |
| `GET /api/demo` | `RATE_LIMIT_MAX` por `RATE_LIMIT_WINDOW_MS` | IP do cliente |
| `GET /api/key-demo` | 5 requisições por 30 segundos | `X-API-Key`, com fallback para IP |

## Execução local

Requisitos: Node.js 20+ e Redis 7+.

```bash
cp .env.example .env
npm install
npm run dev
```

Abra `http://localhost:3000` para usar o painel. Ajuste `REDIS_URL`, `RATE_LIMIT_MAX` e `RATE_LIMIT_WINDOW_MS` no ambiente.

## Docker Compose

O Compose inicia API e Redis com volume persistente para o Redis:

```bash
docker compose up --build
```

Abra `http://localhost:3000` e use o botão **Enviar requisição** ou **Rajada de 5** para observar a cota e os bloqueios.

## Verificações automatizadas

Os testes unitários cobrem o mapeamento das respostas Redis, retry e validação de configuração. A suíte de integração usa Redis real para testar rajadas concorrentes, isolamento entre chaves e expiração da janela.

```bash
npm test
REDIS_URL=redis://localhost:6379 npm run test:integration
```

O cenário concorrente envia 80 operações paralelas à mesma chave e confirma que exatamente 12 são aceitas para uma política de 12 chamadas. O teste de integração pode rodar contra a instância Redis do Compose.

## Estrutura

```text
src/
  limiter.ts       middleware Express e algoritmo Redis Lua
  server.ts        API de demonstração
public/
  index.html       painel interativo
  styles.css       interface responsiva
  app.js           cliente do playground
  assets/          logo e favicon
 tests/             testes unitários e de integração concorrente
 docs/              prévia visual do painel
```

## Licença

Distribuído sob a licença MIT. Consulte [`LICENSE`](LICENSE).
