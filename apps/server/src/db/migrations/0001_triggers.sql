CREATE TRIGGER IF NOT EXISTS league_members_max
   BEFORE INSERT ON league_members
   WHEN (SELECT COUNT(*) FROM league_members WHERE league_id = NEW.league_id)
        >= (SELECT max_managers FROM leagues WHERE id = NEW.league_id)
   BEGIN SELECT RAISE(ABORT, 'league_full'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS squad_players_max
   BEFORE INSERT ON squad_players
   WHEN (SELECT COUNT(*) FROM squad_players WHERE league_id = NEW.league_id AND user_id = NEW.user_id) >= 15
   BEGIN SELECT RAISE(ABORT, 'squad_full'); END;
