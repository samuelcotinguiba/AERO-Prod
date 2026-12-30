package app.aero.comum.web;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import tools.jackson.core.JsonGenerator;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.ValueSerializer;
import tools.jackson.databind.module.SimpleModule;

/** Ajustes do JSON que valem para todas as rotas. */
@Configuration(proxyBeanMethods = false)
class JsonConfig {

	/** Como o {@code toISOString()} do Node: UTC e sempre três casas. O que sobra é cortado, sem arredondar. */
	private static final DateTimeFormatter FORMATO_DO_NODE = new DateTimeFormatterBuilder().appendInstant(3).toFormatter();

	/** O Spring Boot registra no JSON todo módulo do Jackson que for bean. */
	@Bean
	SimpleModule moduloDeDatas() {
		return new SimpleModule().addSerializer(Instant.class, new ValueSerializer<Instant>() {
			@Override
			public void serialize(Instant data, JsonGenerator json, SerializationContext contexto) {
				json.writeString(FORMATO_DO_NODE.format(data));
			}
		});
	}

}
