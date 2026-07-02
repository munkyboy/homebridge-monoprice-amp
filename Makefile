.PHONY: package test

node_image = node:20-alpine

src_files = $(shell find . -iname "*.js")
target/homebridge-monoprice-amp-1.0.0.tgz: package.json config.schema.json $(src_files)
	@mkdir -p target
	docker run -it --rm -v $$PWD:/opt/src -w /opt/src $(node_image) npm pack --pack-destination target

package: target/homebridge-monoprice-amp-1.0.0.tgz

test:
	docker run -it --rm -v $$PWD:/opt/src -w /opt/src $(node_image) node --test

