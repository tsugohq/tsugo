.PHONY: tag patch minor major

BUMP := $(filter patch minor major,$(MAKECMDGOALS))

# make tag patch|minor|major: the two tags of the next version, then a push
# after you confirm. YES=1 pushes without asking, and DRY=1 only shows the
# next version. See scripts/release.sh.
tag:
	@test -n "$(BUMP)" || { echo "usage: make tag patch|minor|major [YES=1] [DRY=1]"; exit 1; }
	@scripts/release.sh $(BUMP) $(if $(DRY),--dry-run) $(if $(YES),--yes)

patch minor major:
	@:
