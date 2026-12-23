package notes

import (
	"context"
	"os"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
	"go.tsugo.dev/sdk"
)

type StatsContext struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
}

type StatsOutput struct {
	Notes int `json:"notes"`
	Words int `json:"words"`
}

// One pool for the life of the program. It connects with the first query.
var pool = sync.OnceValues(func() (*pgxpool.Pool, error) {
	return pgxpool.New(context.Background(), os.Getenv("DATABASE_URL"))
})

// Stats answers GET /notes/stats, because no line in config/routes.ts names it. app/hooks/notes.ts protects it, as it protects the TypeScript files.
func Stats(c *tsugo.Ctx[StatsContext], _ tsugo.None) (out StatsOutput, err error) {
	db, err := pool()

	if err != nil {
		return out, err
	}

	rows, err := db.Query(c, "SELECT text FROM notes WHERE user_id = $1", c.Values.User.ID)

	if err != nil {
		return out, err
	}

	defer rows.Close()

	for rows.Next() {
		var text string

		if err := rows.Scan(&text); err != nil {
			return out, err
		}

		out.Notes++
		out.Words += len(strings.Fields(text))
	}

	return out, rows.Err()
}
